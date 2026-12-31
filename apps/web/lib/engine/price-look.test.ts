import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PRICE_LOOK_MS } from '@/lib/constants/limits'
import { getNearQuote, type NearQuoteInput } from '@/lib/providers/near'
import { waitsOnPrice } from './price-look'
import type { SwapRecord } from './swap'

vi.mock('@/lib/providers/near', () => ({ getNearQuote: vi.fn() }))
const quote = vi.mocked(getNearQuote)

/** The figures of the swap that waited from 15:55 to 19:10 UTC on 2026-12-31; addresses changed. */
const BEGAN = Date.parse('2026-12-31T15:55:00Z')
let swaps = 0
function stuck(changes: Partial<SwapRecord> = {}): SwapRecord {
  return {
    depositAddress: `bitcoincash:q${swaps++}`,
    bridgeQuote: {
      quoteRequest: {
        originAsset: 'nep141:bch.omft.near',
        destinationAsset: 'nep141:bsc-usdt',
        recipient: '0x1',
        refundTo: 'bitcoincash:qme',
        slippageTolerance: 100,
      },
      quote: { amountIn: '2775879', minAmountOut: '5103110276884620000', timeEstimate: 110 },
    },
    ...changes,
  } as unknown as SwapRecord
}
const pays = (amountOut: string) =>
  quote.mockResolvedValue({ quote: { amountOut } } as unknown as Awaited<ReturnType<typeof getNearQuote>>)
const answered = () => new Promise((resolve) => setImmediate(resolve))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(BEGAN + 20 * 60_000)
  quote.mockReset()
})
afterEach(() => void vi.useRealTimers())

describe('waitsOnPrice', () => {
  it('asks nothing while NEAR is within its own estimate', () => {
    vi.setSystemTime(BEGAN + 100_000)
    expect(waitsOnPrice(stuck(), BEGAN)).toBeUndefined()
    expect(quote).not.toHaveBeenCalled()
  })

  it('sees a price under the least, from a dry quote for what was deposited', async () => {
    pays('5087000000000000000')
    const record = stuck()
    expect(waitsOnPrice(record, BEGAN, '2781051')).toBeUndefined()
    await answered()
    expect(waitsOnPrice(record, BEGAN, '2781051')).toBe(true)
    expect(quote).toHaveBeenCalledTimes(1)
    const asked = quote.mock.calls[0]?.[0] as NearQuoteInput
    expect(asked).toMatchObject({ dry: true, swapType: 'EXACT_INPUT', amount: 2_781_051n })
  })

  it('looks again after a minute, and says when the price is back', async () => {
    pays('5087000000000000000')
    const record = stuck()
    waitsOnPrice(record, BEGAN)
    await answered()
    pays('5140000000000000000')
    vi.setSystemTime(Date.now() + PRICE_LOOK_MS)
    expect(waitsOnPrice(record, BEGAN)).toBe(true)
    await answered()
    expect(waitsOnPrice(record, BEGAN)).toBe(false)
    expect(quote).toHaveBeenCalledTimes(2)
  })

  it('keeps the last answer when a look fails, and never throws', async () => {
    pays('5087000000000000000')
    const record = stuck()
    waitsOnPrice(record, BEGAN)
    await answered()
    quote.mockRejectedValue(new Error('fetch failed'))
    vi.setSystemTime(Date.now() + PRICE_LOOK_MS)
    waitsOnPrice(record, BEGAN)
    await answered()
    expect(waitsOnPrice(record, BEGAN)).toBe(true)
  })

  it('says nothing for a swap without a quote to compare', () => {
    expect(waitsOnPrice(stuck({ bridgeQuote: undefined }), BEGAN)).toBeUndefined()
    expect(quote).not.toHaveBeenCalled()
  })
})
