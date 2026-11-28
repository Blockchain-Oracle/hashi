import type { Utxo } from '@/lib/bch/electrum'
import { advance, type SwapRecord } from './swap'

/**
 * NEAR Intents sends the BCH a minute or two after the swap, but its status only turns SUCCESS (and only names the
 * payout) once that transaction is in a Bitcoin Cash block: about 10 minutes on average, 20 or more when blocks are
 * slow (seen live 23 Nov: the payout sat in the mempool while NEAR still said PROCESSING). The person's wallet shows
 * the coin the moment it is broadcast, so the tracker reads the chain too. A coin counts as the payout when it is new
 * since the swap began (absent from the snapshot taken at the first check) and within a tenth of what NEAR promised,
 * scaled to what was really deposited; an unrelated payment of another size is never taken for it.
 */

/** How far the payout may sit from the promised amount: prices move a little between the quote and the swap. */
const PAYOUT_TOLERANCE_PCT = 10n

export const coinKey = (coin: { txid: string; vout: number }) => `${coin.txid}:${coin.vout}`

/** Forward into plain BCH at the person's own address (a swap contract is watched through its own coins). */
export function watchesPayout(record: SwapRecord): boolean {
  return (
    record.provider === 'near' &&
    record.direction === 'in' &&
    record.bchAsset === 'BCH' &&
    !record.arrival &&
    Boolean(record.quoted)
  )
}

/** The new coin on the person's address that is this swap's payout, if it has landed (mempool included). */
export function findPayout(record: SwapRecord, coins: Utxo[], depositedAmount?: string): Utxo | undefined {
  if (!record.bchBefore || !record.quoted || record.status === 'quoted') return undefined
  const seen = new Set(record.bchBefore)
  const amountIn = BigInt(record.amountIn)
  const promised = BigInt(record.quoted.amountOut)
  // Sent from an exchange, the deposit can differ from the quote (its withdrawal fee): the payout follows it.
  const expected =
    depositedAmount && amountIn > 0n ? (promised * BigInt(depositedAmount)) / amountIn : promised
  const low = (expected * (100n - PAYOUT_TOLERANCE_PCT)) / 100n
  const high = (expected * (100n + PAYOUT_TOLERANCE_PCT)) / 100n
  const distance = (coin: Utxo) => (coin.value > expected ? coin.value - expected : expected - coin.value)
  return coins
    .filter((coin) => !coin.token && !seen.has(coinKey(coin)) && coin.value >= low && coin.value <= high)
    .sort((a, b) => {
      const da = distance(a)
      const db = distance(b)
      return da < db ? -1 : da > db ? 1 : 0
    })[0]
}

/** The swap is done: the BCH is in the person's wallet, whatever NEAR's status page says until the next block. */
export function payoutArrived(
  record: SwapRecord,
  coin: Utxo,
  log: (step: string, detail: string) => void,
): SwapRecord {
  log(
    'bridge',
    `${coin.value} sats arrived (${coin.txid})${coin.height > 0 ? '' : ', in the next Bitcoin Cash block soon'}`,
  )
  return advance(record, 'completed', 'BCH arrived in your wallet', {
    bchTxid: coin.txid,
    bchSats: coin.value.toString(),
    receivedAmount: coin.value.toString(),
  })
}
