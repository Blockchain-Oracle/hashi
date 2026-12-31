import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CAULDRON_QUOTE_TTL_MS,
  ENDED_LOOK_BACK_MS,
  ENDED_WATCH_MS,
  NEAR_BCH_DEADLINE_MS,
} from '@/lib/constants/limits'
import { cancellable, payableUntil, quoteDeadline, signedTooLate, watchedAfterEnd } from './expiry'
import { advance, CANCELLED_NOTE, type SwapRecord } from './swap'

const base: SwapRecord = {
  id: 'x',
  createdAt: 1_000_000,
  updatedAt: 1_000_000,
  provider: 'near',
  direction: 'in',
  stable: { chain: 'base', symbol: 'USDC' },
  bchAsset: 'PUSD',
  amountIn: '10000000',
  approvals: 0,
  addresses: { stableSide: '0x1', bchPlain: 'bitcoincash:q', bchToken: 'bitcoincash:z' },
  status: 'quoted',
  events: [],
}

describe('quoteDeadline', () => {
  it("uses NEAR's deposit deadline", () => {
    const record = { ...base, bridgeQuote: { quote: { deadline: '2026-11-17T12:00:00.000Z' } } }
    expect(quoteDeadline(record)).toBe(Date.parse('2026-11-17T12:00:00.000Z'))
  })

  it('stops asking a wallet to pay when NEAR starts refunding, not when its address closes three days later', () => {
    const asked = '2026-12-17T22:29:17.688Z'
    const closes = '2026-12-20T22:29:17.688Z'
    const record = {
      ...base,
      bridgeQuote: { quoteRequest: { deadline: asked }, quote: { deadline: closes } },
    }
    expect(quoteDeadline(record)).toBe(Date.parse(asked))
    expect(quoteDeadline({ ...record, selfSend: true })).toBe(Date.parse(closes))
    // The chat card's server watches until the address closes.
    expect(payableUntil(record)).toBe(Date.parse(closes))
    expect(payableUntil({ ...record, status: 'deposit-sent' })).toBeUndefined()
  })

  it("uses THORChain's quote expiry (seconds)", () => {
    const record = { ...base, provider: 'thorchain' as const, bridgeQuote: { expiry: 1_800_000_000 } }
    expect(quoteDeadline(record)).toBe(1_800_000_000_000)
  })

  it('gives a swap that starts on Cauldron an hour', () => {
    const record = {
      ...base,
      provider: 'cauldron' as const,
      direction: 'local' as const,
      bchFrom: 'BCH' as const,
    }
    expect(quoteDeadline(record)).toBe(base.createdAt + CAULDRON_QUOTE_TTL_MS)
  })

  it('never expires once something moved', () => {
    expect(quoteDeadline({ ...base, status: 'deposit-sent' })).toBeUndefined()
    // PUSD sold, its BCH not yet sent on: the person holds BCH, so the swap waits for them.
    expect(quoteDeadline({ ...base, direction: 'out', cauldronTxid: 'ab'.repeat(32) })).toBeUndefined()
  })
})

describe('a cash-out through NEAR, refunded two hours after its quote', () => {
  const HOUR = 60 * 60_000
  const QUOTED = Date.parse('2026-12-31T15:10:32.000Z')
  const out: SwapRecord = {
    ...base,
    direction: 'out',
    depositAddress: 'bitcoincash:qdeposit',
    bridgeQuote: {
      quoteRequest: { deadline: new Date(QUOTED + NEAR_BCH_DEADLINE_MS).toISOString() },
      quote: { deadline: new Date(QUOTED + 74 * HOUR).toISOString() },
    },
  }
  afterEach(() => void vi.useRealTimers())
  const at = (ms: number) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(ms)
  }

  it('can be approved for its first hour', () => {
    expect(quoteDeadline(out)).toBe(QUOTED + HOUR)
  })

  it('is not sent with under 90 minutes left: its blocks may not make it', () => {
    at(QUOTED + 29 * 60_000)
    expect(signedTooLate(out)).toBe(false)
    at(QUOTED + 30 * 60_000)
    expect(signedTooLate(out)).toBe(true)
  })

  it('leaves a deposit coming in to its own deadline', () => {
    at(QUOTED + HOUR)
    expect(signedTooLate({ ...out, direction: 'in' })).toBe(false)
  })
})

const DEADLINE = '2026-12-17T08:09:41.000Z'
/** 17 Dec 2026: a SOL deposit two wallets would not sign, with no way to close it but waiting an hour. */
const unsigned: SwapRecord = {
  ...base,
  stable: { chain: 'solana', symbol: 'SOL' },
  depositAddress: 'So1deposit',
  bridgeQuote: { quote: { deadline: DEADLINE } },
}

describe('cancellable', () => {
  it('closes an unsigned deposit through NEAR, from a wallet or sent by hand', () => {
    expect(cancellable(unsigned)).toBe(true)
    expect(cancellable({ ...unsigned, selfSend: true })).toBe(true)
  })

  it('closes a swap paid from the Bitcoin Cash wallet until something is signed', () => {
    const out = { ...base, direction: 'out' as const }
    expect(cancellable(out)).toBe(true)
    expect(cancellable({ ...out, sentRaw: '02' })).toBe(false)
    expect(cancellable({ ...out, cauldronTxid: 'ab'.repeat(32) })).toBe(false)
  })

  it('never closes one whose deposit is out, or one it could not look for (THORChain shares its vault)', () => {
    expect(cancellable({ ...unsigned, status: 'deposit-sent', depositTx: 'sig' })).toBe(false)
    expect(cancellable({ ...unsigned, provider: 'thorchain', bridgeQuote: { expiry: 1 } })).toBe(false)
  })
})

describe('watchedAfterEnd', () => {
  const cancelled = advance(unsigned, 'expired', CANCELLED_NOTE)
  const deadline = Date.parse(DEADLINE)

  it('keeps asking about the address until it can no longer be paid', () => {
    expect(watchedAfterEnd(cancelled, deadline - 1)).toBe(true)
    expect(watchedAfterEnd(cancelled, deadline + ENDED_WATCH_MS - 1)).toBe(true)
    expect(watchedAfterEnd(cancelled, deadline + ENDED_WATCH_MS)).toBe(false)
  })

  it('can look back further, for a deposit that landed while Hashi was closed', () => {
    const days = deadline + 5 * ENDED_WATCH_MS * 24
    expect(watchedAfterEnd(cancelled, days, ENDED_LOOK_BACK_MS)).toBe(true)
    expect(watchedAfterEnd(cancelled, deadline + ENDED_LOOK_BACK_MS, ENDED_LOOK_BACK_MS)).toBe(false)
  })

  it('watches a quote that ran out too: its address stays open for days', () => {
    expect(watchedAfterEnd(advance(unsigned, 'expired', 'The quote ran out'), deadline - 1)).toBe(true)
  })

  it('leaves alone a swap still open, and one that never had an address of its own', () => {
    expect(watchedAfterEnd(unsigned, deadline - 1)).toBe(false)
    const out = advance({ ...base, direction: 'out' }, 'expired', CANCELLED_NOTE)
    expect(watchedAfterEnd(out, deadline - 1)).toBe(false)
  })
})
