import { listUnspent, type Utxo } from '@/lib/bch/electrum'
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

/** More coins than this is an exchange or a public address: its payments are many people's, and take long to read. */
const ONE_PERSONS_COINS = 200
/** Longer than this and NEAR's answer goes ahead without the chain's; a later check picks the same read up. */
const COINS_WAIT_MS = 4_000

const reading = new Map<string, Promise<Utxo[] | undefined>>()
const crowded = new Set<string>()

/**
 * The coins at the address the BCH goes to, or undefined when they cannot help: out of reach, slow, or too many to be
 * one person's (a pasted exchange address; the well-known burn address holds 55,000, 25 seconds to read). There, a
 * payment of about the right size could be anyone's, so NEAR's status alone says when the swap is done.
 */
export function payoutCoins(address: string): Promise<Utxo[] | undefined> {
  if (crowded.has(address)) return Promise.resolve(undefined)
  let read = reading.get(address)
  if (!read) {
    read = listUnspent(address)
      .then((coins) => {
        if (coins.length <= ONE_PERSONS_COINS) return coins
        crowded.add(address)
        return undefined
      })
      .catch(() => undefined)
      .finally(() => reading.delete(address))
    reading.set(address, read)
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), COINS_WAIT_MS)
  })
  return Promise.race([read, late]).finally(() => clearTimeout(timer))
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
