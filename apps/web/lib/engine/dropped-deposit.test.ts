import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NEAR_STATUS_PENDING } from '@/lib/providers/near-status.fixture'
import { checkBridge, settlePending } from './runner'
import type { SwapRecord } from './swap'

/**
 * A Bitcoin Cash deposit that a server took and the network then dropped (28 Nov 2026: a 0.29 PUSD sale paying NEAR
 * lost a race for a pool coin to another trade mined first, and the swap waited for a block forever). The swap goes
 * back to its approval only on proof: the transaction is unknown to the network, and the same signed transaction,
 * sent again, is refused because its coins are spent. Anything less keeps it waiting.
 */

const chain = vi.hoisted(() => ({
  known: false,
  unreachable: false,
  resend: 'refused' as 'refused' | 'accepted' | 'unknown',
}))
vi.mock('@/lib/bch/electrum', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/bch/electrum')>()
  return {
    ...real,
    listUnspent: vi.fn(async () => []),
    transactionHeight: vi.fn(async () => {
      if (chain.unreachable) throw new Error('Hashi could not reach the Bitcoin Cash network just now')
      return chain.known ? 0 : undefined
    }),
    broadcast: vi.fn(async () => {
      if (chain.resend === 'accepted') return 'a0c6'
      if (chain.resend === 'unknown') throw new real.BroadcastRefused('connection lost', true)
      throw new real.BroadcastRefused(
        'the transaction was rejected by network rules. bad-txns-inputs-missingorspent',
      )
    }),
  }
})
vi.mock('@/lib/providers/near', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/providers/near')>()),
  getNearStatus: vi.fn(async () => ({ ...NEAR_STATUS_PENDING, status: 'PENDING_DEPOSIT' })),
}))

const SENT_AT = Date.parse('2026-11-28T18:22:07Z')
let txid = 0

function sale(overrides: Partial<SwapRecord> = {}): SwapRecord {
  txid++
  return {
    id: `pusd-029-${txid}`,
    createdAt: SENT_AT - 10_000,
    updatedAt: SENT_AT,
    provider: 'near',
    direction: 'out',
    stable: { chain: 'base', symbol: 'USDC' },
    bchAsset: 'PUSD',
    amountIn: '29',
    approvals: 1,
    addresses: {
      bchPlain: 'bitcoincash:qrmv9356fw89fugegc6dm0nspv673yczwyh3jfs43p',
      bchToken: 'bitcoincash:zrmv9356fw89fugegc6dm0nspv673yczwy2ycl9xk3',
      stableSide: '0x481231a8DFE80B16Cdf823116eB62a71342b3210',
    },
    depositAddress: 'bitcoincash:qqqvh7k59mn2dztu3k0rxykuk8r8nceywuvc3rvl30',
    quoted: { amountOut: '283100', minAmountOut: '280300', etaSeconds: 109 },
    status: 'deposit-sent',
    bchTxid: `a0c6${txid}`,
    sentRaw: '0200',
    events: [{ at: SENT_AT, status: 'deposit-sent', note: 'Sale and deposit in one transaction' }],
    ...overrides,
  }
}

beforeEach(() => {
  chain.unreachable = false
  chain.known = false
  chain.resend = 'refused'
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] })
})

async function check(record: SwapRecord, minutesAfter: number) {
  vi.setSystemTime(SENT_AT + minutesAfter * 60_000)
  const result = checkBridge(record, () => {})
  await vi.advanceTimersByTimeAsync(10_000)
  return result
}

describe('a deposit the network dropped', () => {
  it('goes back to its approval once the same signed transaction is refused for spent coins', async () => {
    const next = await check(sale(), 5)
    expect(next.status).toBe('quoted')
    expect(next.bchTxid).toBeUndefined()
    expect(next.sentRaw).toBeUndefined()
    expect(next.events.at(-1)?.note).toContain('did not go through')
  })

  it('is left alone in its first minutes (propagation takes seconds, the check waits three minutes)', async () => {
    const next = await check(sale(), 1)
    expect(next.status).toBe('deposit-sent')
  })

  it('is left alone while the network still knows the transaction', async () => {
    chain.known = true
    expect((await check(sale(), 5)).status).toBe('deposit-sent')
  })

  it('is sent again, not reset, when the network takes the same transaction', async () => {
    chain.resend = 'accepted'
    expect((await check(sale(), 5)).status).toBe('deposit-sent')
  })

  it('is left alone when the second send has no clear answer', async () => {
    chain.resend = 'unknown'
    expect((await check(sale(), 5)).status).toBe('deposit-sent')
  })

  it('says a plain BCH payment was dropped without blaming a Cauldron pool', async () => {
    const next = await check(sale({ bchAsset: 'BCH' }), 5)
    expect(next.status).toBe('quoted')
    expect(next.events.at(-1)?.note).toContain('BCH payment did not go out')
  })
})

describe('a send whose answer was lost', () => {
  // Saved before it was sent; the approval that follows settles it, and never asks the wallet again.
  const lost = (): SwapRecord => {
    const { bchTxid: _id, sentRaw: _raw, ...rest } = sale({ status: 'quoted', events: [] })
    return {
      ...rest,
      sending: {
        stage: 'deposit',
        raw: '0200',
        status: 'deposit-sent',
        note: 'Sale and deposit in one transaction',
        patch: { approvals: 1 },
      },
    }
  }
  const settle = (record: SwapRecord) => settlePending(record, {}, () => {})

  it('moves on when the network has it', async () => {
    chain.known = true
    const next = await settle(lost())
    expect(next.status).toBe('deposit-sent')
    expect(next.bchTxid).toMatch(/^[0-9a-f]{64}$/)
    expect(next.sending).toBeUndefined()
  })

  it('sends the same transaction again when the network does not have it', async () => {
    chain.resend = 'accepted'
    const next = await settle(lost())
    expect(next.status).toBe('deposit-sent')
    expect(next.sentRaw).toBe('0200')
  })

  it('clears it, for a new approval, only when its coins are spent elsewhere', async () => {
    const next = await settle(lost())
    expect(next.status).toBe('quoted')
    expect(next.sending).toBeUndefined()
    expect(next.bchTxid).toBeUndefined()
  })

  it('stops, signing nothing, while the outcome stays unknown', async () => {
    chain.resend = 'unknown'
    await expect(settle(lost())).rejects.toThrow()
    chain.unreachable = true
    await expect(settle(lost())).rejects.toThrow('nothing new will be signed')
  })
})
