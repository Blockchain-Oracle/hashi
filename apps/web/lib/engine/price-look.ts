import { NEAR_DEADLINE_MS, PRICE_LOOK_MS } from '@/lib/constants/limits'
import { getNearQuote, type NearQuoteResponse } from '@/lib/providers/near'
import type { SwapRecord } from './swap'

/** How long one look may take: it never holds up a status check, only its own answer. */
const LOOK_TIMEOUT_MS = 15_000

interface Look {
  at: number
  short?: boolean
}
const looks = new Map<string, Look>()

/**
 * Whether a swap NEAR has been filling for longer than its own estimate waits on the price. NEAR's status says only
 * "processing"; a price for the same amount now, under the least this swap may pay, says why nobody fills it. Asked in
 * the background at most once a minute, so this returns the last answer: undefined until there is one, and while NEAR
 * is still within its estimate. `since`: when NEAR began.
 */
export function waitsOnPrice(record: SwapRecord, since: number, deposited?: string): boolean | undefined {
  const { quote, quoteRequest } = (record.bridgeQuote ?? {}) as Partial<NearQuoteResponse>
  const key = record.depositAddress
  const now = Date.now()
  if (!key || !quote?.minAmountOut || !quoteRequest || now < since + quote.timeEstimate * 1000)
    return undefined
  const last = looks.get(key)
  if (last && now - last.at < PRICE_LOOK_MS) return last.short
  // Bounded: a long-running server (the chat card's) follows many swaps over its life.
  if (looks.size > 500) looks.clear()
  looks.set(key, { ...last, at: now })
  const text = (field: string) => String(quoteRequest[field] ?? '')
  void getNearQuote(
    {
      dry: true,
      swapType: 'EXACT_INPUT',
      originAsset: text('originAsset'),
      destinationAsset: text('destinationAsset'),
      amount: BigInt(deposited ?? quote.amountIn),
      recipient: text('recipient'),
      refundTo: text('refundTo'),
      slippageBps: Number(quoteRequest.slippageTolerance ?? 100),
      deadline: new Date(now + NEAR_DEADLINE_MS),
    },
    AbortSignal.timeout(LOOK_TIMEOUT_MS),
  )
    .then((price) =>
      looks.set(key, { at: now, short: BigInt(price.quote.amountOut) < BigInt(quote.minAmountOut) }),
    )
    // No answer this time: the last one stands until the next look.
    .catch(() => {})
  return last?.short
}
