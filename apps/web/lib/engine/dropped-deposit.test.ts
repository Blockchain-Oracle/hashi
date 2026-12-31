import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NEAR_STATUS_PENDING } from '@/lib/providers/near-status.fixture'
import { checkBridge, settlePending } from './runner'
import type { SwapRecord } from './swap'

/**
 * A Bitcoin Cash deposit that a server took and the network then dropped (28 Nov 2026: a 0.29 PUSD sale paying NEAR
 * lost a race for a pool coin to another trade mined first, and the swap waited for a block forever). The swap goes
 * back to its approval only on proof: the transaction is unknown to the network AND a coin it spends was spent by
 * another transaction already in a block. A refusal alone is no proof (a server that has not seen an unconfirmed
 * parent calls the coin missing too, while the transaction may be alive elsewhere).
 */

const chain = vi.hoisted(() => ({
  known: false,
  unreachable: false,
  /** conflictConfirmed's answer: proof, no proof, or the network could not be asked. */
  conflict: true as boolean | undefined,
  resend: 'refused' as 'refused' | 'accepted' | 'unknown',
  resent: 0,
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
    conflictConfirmed: vi.fn(async () => chain.conflict),
    broadcast: vi.fn(async () => {
      chain.resent++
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
  chain.conflict = true
  chain.resend = 'refused'
  chain.resent = 0
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] })
})

async function check(record: SwapRecord, minutesAfter: number) {
  vi.setSystemTime(SENT_AT + minutesAfter * 60_000)
  const result = checkBridge(record, () => {})
  await vi.advanceTimersByTimeAsync(10_000)
  return result
}

describe('a deposit the network dropped', () => {
  it('goes back to its approval once a coin it spends was spent by a confirmed transaction', async () => {
    const next = await check(sale(), 5)
    expect(next.status).toBe('quoted')
    expect(next.bchTxid).toBeUndefined()
    expect(next.sentRaw).toBeUndefined()
    expect(next.events.at(-1)?.note).toContain('did not go through')
    expect(chain.resent).toBe(0)
  })

  it('is never reset without that proof: the same transaction is sent again instead', async () => {
    chain.conflict = false
    chain.resend = 'accepted'
    const next = await check(sale(), 5)
    expect(next.status).toBe('deposit-sent')
    expect(chain.resent).toBe(1)
  })

  it('stays as it is when the second send is refused without proof (a server missing a parent, say)', async () => {
    chain.conflict = false
    expect((await check(sale(), 5)).status).toBe('deposit-sent')
  })

  it('stays as it is when the network could not be asked for proof', async () => {
    chain.conflict = undefined
    expect((await check(sale(), 5)).status).toBe('deposit-sent')
    expect(chain.resent).toBe(0)
  })

  it('is never reset on a guess when no signed copy was kept (a swap from before it was)', async () => {
    const { sentRaw: _raw, ...old } = sale()
    expect((await check(old, 5)).status).toBe('deposit-sent')
  })

  it('is left alone in its first minutes, and while the network still knows the transaction', async () => {
    expect((await check(sale(), 1)).status).toBe('deposit-sent')
    chain.known = true
    expect((await check(sale(), 5)).status).toBe('deposit-sent')
  })

  it('says a plain BCH payment was dropped without blaming a Cauldron pool', async () => {
    const next = await check(sale({ bchAsset: 'BCH' }), 5)
    expect(next.status).toBe('quoted')
    expect(next.events.at(-1)?.note).toContain('BCH payment did not go out')
  })
})

describe('a send whose answer was lost', () => {
  // Saved before it was sent; settling it never asks the wallet again.
  const lost = (deadline?: string): SwapRecord => {
    const { bchTxid: _id, sentRaw: _raw, ...rest } = sale({ status: 'quoted', events: [] })
    return {
      ...rest,
      ...(deadline
        ? {
            bridgeQuote: {
              quote: { deadline },
              quoteRequest: { deadline },
            } as unknown as SwapRecord['bridgeQuote'],
          }
        : {}),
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

  it('sends the same transaction again when the network does not have it and nothing proves it dead', async () => {
    chain.conflict = false
    chain.resend = 'accepted'
    const next = await settle(lost())
    expect(next.status).toBe('deposit-sent')
    expect(next.sentRaw).toBe('0200')
  })

  it('clears it, for a new approval, only on proof that it can never go through', async () => {
    const next = await settle(lost())
    expect(next.status).toBe('quoted')
    expect(next.sending).toBeUndefined()
    expect(chain.resent).toBe(0)
  })

  it('stops, signing nothing, while the outcome stays unknown', async () => {
    chain.conflict = false
    await expect(settle(lost())).rejects.toThrow("can't confirm yet")
    chain.resend = 'unknown'
    await expect(settle(lost())).rejects.toThrow("can't confirm yet")
    chain.unreachable = true
    await expect(settle(lost())).rejects.toThrow('nothing new will be signed')
  })

  it('is not sent again with too little of the refund time left, and says what to do', async () => {
    chain.conflict = false
    chain.resend = 'accepted'
    const soon = new Date(Date.now() + 80 * 60_000).toISOString()
    await expect(settle(lost(soon))).rejects.toThrow('start a new swap')
    expect(chain.resent).toBe(0)
  })
})
