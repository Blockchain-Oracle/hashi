import { describe, expect, it } from 'vitest'
import { OUTSIDE_COINS, type OutsideCoin } from '@/lib/constants/assets'
import { depositApprovals } from './costs'
import { quoteForReceive } from './receive'
import type { QuoteRequest, RouteOutcome } from './types'

const usdc = OUTSIDE_COINS.find((c) => c.symbol === 'USDC' && c.chain === 'base') as OutsideCoin
const eth = OUTSIDE_COINS.find((c) => c.symbol === 'ETH' && c.chain === 'base') as OutsideCoin

/** 1,000 PUSD wanted, paid in USDC. */
const request: QuoteRequest = {
  pair: { direction: 'in', coin: usdc, bchAsset: 'PUSD' },
  amount: 100_000n,
  exact: 'receive',
  slippageBps: 100,
}

/** A route that answers with `out(paid)` cents, and remembers what it was asked. */
function route(out: (paid: bigint) => bigint) {
  const asked: QuoteRequest[] = []
  const quote = async (r: QuoteRequest) => {
    asked.push(r)
    return { ok: true, route: { amountIn: r.amount, amountOut: out(r.amount) } } as unknown as RouteOutcome
  }
  return { quote, asked }
}

function received(outcome: RouteOutcome): bigint {
  if (!outcome.ok) throw new Error('no route')
  return outcome.route.amountOut
}

describe('typing what should arrive', () => {
  it('finds a pay amount that covers it, close above, through a fixed fee and a spread', async () => {
    // $0.40 taken off the top, then 0.6% lost: USDC has 6 decimals, PUSD 2.
    const { quote, asked } = route((paid) => ((paid / 10_000n - 40n) * 994n) / 1000n)
    const out = received(await quoteForReceive(request, 1_000_000_000n, quote))
    expect(out).toBeGreaterThanOrEqual(request.amount)
    expect(out).toBeLessThanOrEqual(request.amount + 50n)
    expect(asked.length).toBeLessThanOrEqual(4)
    expect(asked.every((r) => r.exact === 'pay')).toBe(true)
  })

  it('adds the last cent when paying in a dollar that only has cents', async () => {
    // 1 USDC wanted, $0.10 of fees and 0.1% lost. Less than a cent short used to count as nothing left to add.
    const { quote } = route((paid) => ((paid - 10n) * 10_000n * 9_990n) / 10_000n)
    const pair = { direction: 'out', coin: usdc, bchAsset: 'PUSD' } as const
    const outcome = await quoteForReceive({ ...request, pair, amount: 1_000_000n }, 140n, quote)
    expect(received(outcome)).toBeGreaterThanOrEqual(1_000_000n)
    expect(received(outcome)).toBeLessThanOrEqual(1_010_000n)
  })

  it('keeps going when the trade moves the pool, until the amount is covered', async () => {
    // A pool of $10,000 a side: $8,000 out takes $40,000 in, and every quote on the way up falls short.
    const pool = (paid: bigint) => (1_000_000n * (paid / 10_000n)) / (1_000_000n + paid / 10_000n)
    const { quote, asked } = route(pool)
    const out = received(await quoteForReceive({ ...request, amount: 800_000n }, 8_000_000_000n, quote))
    expect(out).toBeGreaterThanOrEqual(800_000n)
    expect(out).toBeLessThanOrEqual(808_000n)
    expect(asked.length).toBeLessThanOrEqual(10)
  })

  it('says so when a route can never bring that much, instead of offering less', async () => {
    const pool = (paid: bigint) => (1_000_000n * (paid / 10_000n)) / (1_000_000n + paid / 10_000n)
    const { quote } = route(pool)
    const outcome = await quoteForReceive({ ...request, amount: 1_200_000n }, 8_000_000_000n, quote)
    expect(outcome).toMatchObject({ ok: false, reason: 'no-liquidity' })
  })

  it("passes on a provider's refusal", async () => {
    const refused = { ok: false, reason: 'unavailable' } as unknown as RouteOutcome
    expect(await quoteForReceive(request, 1_000_000_000n, async () => refused)).toBe(refused)
  })
})

describe('how often the paying wallet is asked', () => {
  it("is twice only for a token through THORChain: a network's own coin has nothing to allow", () => {
    expect(depositApprovals('thorchain', usdc)).toBe(2)
    expect(depositApprovals('thorchain', eth)).toBe(1)
    expect(depositApprovals('near', usdc)).toBe(1)
  })
})
