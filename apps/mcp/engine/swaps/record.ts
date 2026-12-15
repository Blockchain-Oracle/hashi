// What the server keeps per swap: hashi.cash's own SwapRecord (lib/engine/swap.ts), plus what only a card swap
// needs: the hash of the card's key (its right to change the swap), when it was cancelled, whether a THORChain
// deposit was checked against the swap, and a signed payment on its way out.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { OUTSIDE_COINS, type OutsideCoin } from '../../../web/lib/constants/assets'
import { isTerminal, type SwapRecord } from '../../../web/lib/engine/swap'

export type CardRecord = SwapRecord & {
  /** sha256 of the key the card got when it started the swap; every change must bring the key. */
  cardKeyHash?: string
  /** The person cancelled before any deposit. The swap is still watched until its quote runs out. */
  cancelledAt?: number
  /** A THORChain deposit's transaction was matched to this swap's vault, token, amount and memo. */
  depositChecked?: boolean
  /**
   * Out of Bitcoin Cash: a payment the wallet signed, saved just before it is broadcast and cleared once the swap
   * records it sent. Still set later means the broadcast's reply was lost (a crash, a dropped connection): that same
   * transaction is sent again, never a new one, so the wallet can't pay twice.
   */
  broadcasting?: { stage: 'sale' | 'deposit'; raw: string; at: number }
}

export const SLIPPAGE_BPS = 100

export type Log = (step: string, detail: string) => void
export const logFor =
  (id: string): Log =>
  (step, detail) =>
    console.log(JSON.stringify({ at: new Date().toISOString(), swap: id, step, detail }))
export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * What a person may read about a failure: the engine's own words (written for people), never a system error such as
 * a file path or a socket, which stays in the server's log.
 */
export function publicMessage(error: unknown) {
  const code = (error as { code?: unknown } | undefined)?.code
  if (typeof code === 'string' && /^E[A-Z]+$/.test(code)) {
    console.error(
      JSON.stringify({ at: new Date().toISOString(), step: 'system error', detail: String(error) }),
    )
    return 'Hashi could not do that right now. Nothing was sent; try again in a moment.'
  }
  return messageOf(error)
}

export function findStable(id: string): OutsideCoin {
  const stable = OUTSIDE_COINS.find((s) => `${s.symbol}.${s.chain}` === id)
  if (!stable) throw new Error(`Hashi doesn't take ${id}`)
  return stable
}

export function toBase(amount: string, decimals: number): bigint {
  if (!/^\d+(\.\d+)?$/.test(amount)) throw new Error('Not an amount')
  const [whole = '0', fraction = ''] = amount.split('.')
  return BigInt(whole + fraction.padEnd(decimals, '0').slice(0, decimals))
}

/**
 * Into PUSD or MUSD, the swap contract returns the BCH when Cauldron stays under the floor until its refund time:
 * the swap is over (nothing more happens), though its status stays `bch-arrived`.
 */
export const isReturned = (record: SwapRecord) =>
  record.status === 'bch-arrived' && Boolean(record.arrival?.returnTxid)

/** Nothing more will happen to it: done, refunded, failed, expired, or its BCH returned. */
export const isFinished = (record: SwapRecord) => isTerminal(record) || isReturned(record)

// ── the card's key ────────────────────────────────────────────────────────────────────────────────────────────────
// A swap's id reads it (the agent knows it, to show the swap again); only the card that started it can change it.
const hashOf = (key: string) => createHash('sha256').update(key).digest('hex')

export function newCardKey() {
  const key = randomBytes(32).toString('base64url')
  return { key, hash: hashOf(key) }
}

export function assertCardKey(record: CardRecord, key: string | undefined) {
  const expected = record.cardKeyHash
  const given = key ? Buffer.from(hashOf(key), 'hex') : Buffer.alloc(32)
  if (!expected || !timingSafeEqual(Buffer.from(expected, 'hex'), given))
    throw new Error('Only the card that started this swap can change it.')
}
