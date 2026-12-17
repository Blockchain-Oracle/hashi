import { pairSides } from '@/lib/engine/pair'
import { displayDecimals } from '@/lib/format'
import type { UsdPrices } from './costs'
import type { Pair, QuoteRequest, RouteOutcome } from './types'

/**
 * "I want 1,000 PUSD": the pay amount that brings it, worked back from ordinary quotes. Each provider is asked what a
 * first guess returns, and the guess is corrected by how far off it was, so this works the same on every route and the
 * swap that runs is the one a typed pay amount would have started. (NEAR's own EXACT_OUTPUT quote holds about 1% more
 * back until the swap settles; this does not.)
 */

const MAX_ROUNDS = 4
/** Close enough: within 0.05% above what was asked for, or one step of the smallest amount the asset shows. */
const CLOSE_BPS = 5n
const BPS = 10_000n

function max(a: bigint, b: bigint) {
  return a > b ? a : b
}

/** `a / b` rounded up, whatever their signs: a fraction of the smallest unit is still owed. */
function ceilDiv(a: bigint, b: bigint) {
  const whole = a / b
  return a % b !== 0n && a < 0n === b < 0n ? whole + 1n : whole
}

/** Up to the next amount the asset is shown in, so the wallet asks for exactly the number on the card. */
export function roundUpToShown(amount: bigint, decimals: number, symbol: string): bigint {
  const dropped = decimals - displayDecimals(symbol)
  if (dropped <= 0) return amount
  const unit = 10n ** BigInt(dropped)
  return ((amount + unit - 1n) / unit) * unit
}

/** A first pay amount for `wanted` of the receiving asset, from live prices (PUSD and MUSD count as a dollar here). */
export function firstGuess(pair: Pair, wanted: bigint, prices: UsdPrices | undefined): bigint | undefined {
  const { pay, receive } = pairSides(pair)
  const usd = (symbol: string) => prices?.[symbol] ?? (/USD/.test(symbol) ? 1 : undefined)
  const [payUsd, receiveUsd] = [usd(pay.symbol), usd(receive.symbol)]
  if (!payUsd || !receiveUsd) return undefined
  const value = (Number(wanted) / 10 ** receive.decimals) * receiveUsd
  return BigInt(Math.ceil((value / payUsd) * 10 ** pay.decimals))
}

export async function quoteForReceive(
  request: QuoteRequest,
  guess: bigint,
  quote: (request: QuoteRequest) => Promise<RouteOutcome>,
): Promise<RouteOutcome> {
  const { pay, receive } = pairSides(request.pair)
  const wanted = request.amount
  const step = 10n ** BigInt(Math.max(0, receive.decimals - displayDecimals(receive.symbol)))
  const slack = max((wanted * CLOSE_BPS) / BPS, step)

  let amount = roundUpToShown(guess, pay.decimals, pay.symbol)
  let last: { amount: bigint; out: bigint } | undefined
  let enough: RouteOutcome | undefined
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const outcome = await quote({ ...request, exact: 'pay', amount })
    if (!outcome.ok) return enough ?? outcome
    const out = outcome.route.amountOut
    if (out >= wanted) {
      enough = outcome
      if (out <= wanted + slack) return outcome
    }
    if (out <= 0n) return enough ?? outcome
    // Two quotes give the route's real slope (its fixed fees fall out of it); one gives the plain ratio.
    const aim = wanted + slack / 4n
    const next =
      last && out !== last.out && amount !== last.amount
        ? amount + ceilDiv((aim - out) * (amount - last.amount), out - last.out)
        : ceilDiv(amount * aim, out)
    last = { amount, out }
    const rounded = roundUpToShown(max(next, 1n), pay.decimals, pay.symbol)
    if (rounded === amount) return enough ?? outcome
    amount = rounded
  }
  return enough ?? quote({ ...request, exact: 'pay', amount })
}
