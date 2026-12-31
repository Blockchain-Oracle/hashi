import type { ChainId } from '@/lib/constants/chains'
import {
  CAULDRON_QUOTE_TTL_MS,
  ENDED_WATCH_MS,
  NEAR_BCH_DEADLINE_MS,
  NEAR_BCH_TRAVEL_MS,
  NEAR_BITCOIN_DEADLINE_MS,
  NEAR_DEADLINE_MS,
} from '@/lib/constants/limits'
import { CANCELLED_NOTE, isAsked, type SwapRecord } from './swap'

/** How long NEAR waits for a deposit into Bitcoin Cash: a Bitcoin block can take most of an hour. */
export function nearDepositMs(chain: ChainId): number {
  return chain === 'bitcoin' ? NEAR_BITCOIN_DEADLINE_MS : NEAR_DEADLINE_MS
}

/**
 * When a swap that has moved nothing stops being usable: its bridge quote's deadline (the time Hashi asked NEAR for, or
 * THORChain's quote expiry), or an hour for one that starts with a Cauldron trade. Undefined once anything moved,
 * including a sale of PUSD or MUSD whose BCH is still to be sent on.
 */
export function quoteDeadline(record: SwapRecord): number | undefined {
  if (record.status !== 'quoted' || record.cauldronTxid) return undefined
  return payBy(record) ?? bridgeDeadline(record) ?? record.createdAt + CAULDRON_QUOTE_TTL_MS
}

/**
 * NEAR answers a quote with two dates: the one Hashi asked for, past which it refunds a deposit, and the day its address
 * closes, three days later. A wallet is asked to pay only before the first. A swap sent by hand waits until the second:
 * an exchange can take hours, and its screen says when the time at this price is up.
 */
function payBy(record: SwapRecord): number | undefined {
  if (record.selfSend) return undefined
  const at = refundsAt(record)
  if (at === undefined) return undefined
  // A deposit on a slow chain is given hours to get into a block, not hours to be approved.
  const given =
    record.direction === 'out'
      ? NEAR_BCH_DEADLINE_MS
      : record.stable
        ? nearDepositMs(record.stable.chain)
        : NEAR_DEADLINE_MS
  return at - (given - NEAR_DEADLINE_MS)
}

/** When NEAR starts sending back a swap it has not finished: the time Hashi asked for with the quote. */
function refundsAt(record: SwapRecord): number | undefined {
  if (record.provider !== 'near') return undefined
  const quote = record.bridgeQuote as { quoteRequest?: { deadline?: string } } | undefined
  const at = Date.parse(quote?.quoteRequest?.deadline ?? '')
  return Number.isFinite(at) ? at : undefined
}

/**
 * Whether a payment the wallet has just signed comes too late to send: past its bridge quote or, out of Bitcoin Cash
 * through NEAR, with too little time left for its blocks before NEAR would send it back.
 */
export function signedTooLate(record: SwapRecord): boolean {
  const refund = record.direction === 'out' ? refundsAt(record) : undefined
  return refund === undefined ? quoteRanOut(record) : Date.now() >= refund - NEAR_BCH_TRAVEL_MS
}

/** Whether the bridge would only send back a payment that reached it now (NEAR's refund time), or its quote is over. */
export function refundBegan(record: SwapRecord): boolean {
  const refund = refundsAt(record)
  return refund === undefined ? quoteRanOut(record) : Date.now() >= refund
}

/**
 * When nothing can pay an unsent swap any more: NEAR's address closing, or the end of any other quote. The chat card's
 * server, which has no later look at an ended swap, keeps one open until then.
 */
export function payableUntil(record: SwapRecord): number | undefined {
  const deadline = quoteDeadline(record)
  return deadline === undefined ? undefined : Math.max(deadline, bridgeDeadline(record) ?? deadline)
}

/**
 * The bridge quote's own deadline (NEAR's address closing, THORChain's quote expiry), whatever else has moved: a
 * payment to the bridge must go out before it, even after a sale of PUSD or MUSD has re-quoted the bridge.
 */
export function bridgeDeadline(record: SwapRecord): number | undefined {
  if (record.provider === 'near' && record.bridgeQuote) {
    const deadline = (record.bridgeQuote as { quote?: { deadline?: string } }).quote?.deadline
    const at = Date.parse(deadline ?? '')
    return Number.isFinite(at) ? at : record.createdAt + NEAR_DEADLINE_MS
  }
  if (record.provider === 'thorchain' && record.bridgeQuote) {
    return (record.bridgeQuote as { expiry: number }).expiry * 1000
  }
  return undefined
}

/**
 * Whether the person can close this swap: nothing went out, as far as its record goes. Paid from the Bitcoin Cash
 * wallet, the record is the whole truth (Hashi alone sends, and saves every send first). Paid from another network
 * through NEAR, a wallet or an exchange sends by itself and its answer can be lost, so NEAR is asked about the swap's
 * own address at the tap and for as long as that address can be paid (`watchedAfterEnd`). Never THORChain going in:
 * its vault is shared, so a deposit Hashi never heard of could not be found. That quote runs out by itself.
 */
export function cancellable(record: SwapRecord): boolean {
  if (record.status !== 'quoted') return false
  if (record.cauldronTxid || record.bchTxid || record.depositTx || record.sentRaw) return false
  // A wallet that sends by itself can be left waiting; a payment Hashi holds signed is settled first.
  if (record.sending && !isAsked(record)) return false
  return record.direction !== 'in' || (record.provider === 'near' && Boolean(record.depositAddress))
}

/** The bridge's quote has run out: a deposit sent now would come back as a refund. */
export function quoteRanOut(record: SwapRecord): boolean {
  const deadline = bridgeDeadline(record) ?? quoteDeadline(record)
  return deadline !== undefined && Date.now() >= deadline
}

export function wasCancelled(record: SwapRecord): boolean {
  return record.status === 'expired' && record.events.at(-1)?.note === CANCELLED_NOTE
}

/**
 * A swap that was cancelled, or ran out, whose NEAR address could still be paid (an approval left open in the wallet, an
 * exchange's send), or could have been, looking back as far as `watch`.
 */
export function watchedAfterEnd(record: SwapRecord, now: number, watch = ENDED_WATCH_MS): boolean {
  if (
    record.status !== 'expired' ||
    record.provider !== 'near' ||
    record.direction !== 'in' ||
    !record.depositAddress
  )
    return false
  const deadline = bridgeDeadline(record)
  return deadline !== undefined && now < deadline + watch
}
