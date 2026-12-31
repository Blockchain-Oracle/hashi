import { del, entries, get, set } from 'idb-keyval'
import type { ArrivalTerms } from '@/lib/bch/arrival/contract'
import type { BchAssetId, OutsideSymbol } from '@/lib/constants/assets'
import type { ExternalChainId } from '@/lib/constants/chains'
import type { Direction, RouteVia, SwapAddresses } from './types'

/**
 * One swap, from quote to the last transaction, saved in the browser (IndexedDB) after every step. Closing the tab
 * loses nothing: on return, the record says exactly which step comes next. Amounts are strings (base units) so the
 * record survives storage as plain data.
 */

export type SwapStatus =
  /** A real quote exists; nothing sent yet. */
  | 'quoted'
  /** The person's deposit transaction is out; the bridge has not reported it yet. */
  | 'deposit-sent'
  /** The bridge is working (NEAR PROCESSING / THORChain stages). */
  | 'bridging'
  /** BCH has landed on the person's address and waits to be swapped into PUSD or MUSD. */
  | 'bch-arrived'
  /** The Cauldron trade is out. */
  | 'swapping'
  | 'completed'
  | 'refunded'
  | 'failed'
  /** The quote ran out before the person's first approval: nothing was sent. */
  | 'expired'

export const TERMINAL: SwapStatus[] = ['completed', 'refunded', 'failed', 'expired']

/** The history note of a swap the person cancelled before anything was sent (it ends as expired). */
export const CANCELLED_NOTE = 'Cancelled: nothing was sent'

/** A send whose answer has not come back yet, and how the swap moves on once it is out. */
export interface PendingSend {
  /**
   * The Cauldron sale before a bridge payment, the payment to the bridge (one transaction or the second), or a
   * Cauldron trade that completes the swap (one that stays on Bitcoin Cash, or the BCH that arrived turned into
   * PUSD or MUSD).
   */
  stage: 'sale' | 'deposit' | 'trade'
  /** The signed transaction; empty when the wallet signs and sends in one go. */
  raw: string
  status: SwapStatus
  note: string
  patch: Partial<SwapRecord>
  /** Paid on another network than Bitcoin Cash (lib/engine/outside-pay.ts). */
  outside?: OutsideSend
}

/** How a payment on another network than Bitcoin Cash is settled when its answer was lost. */
export type OutsideSend =
  /** Hashi holds the signed payment, so it finds it or sends the same one again. Tron refuses it after `expires`. */
  | { kind: 'tron'; txid: string; expires: number }
  | { kind: 'bitcoin'; txid: string }
  /** The wallet sends by itself: only the swap's own deposit address can say. Past `until` it can no longer pay. */
  | { kind: 'asked'; until: number }

export interface SwapEvent {
  at: number
  status: SwapStatus
  note: string
}

export interface SwapRecord {
  id: string
  createdAt: number
  updatedAt: number
  provider: RouteVia
  direction: Direction
  /** The stablecoin side of a bridged swap; absent when the swap stays on Bitcoin Cash. */
  stable?: { chain: ExternalChainId; symbol: OutsideSymbol }
  /** Bridged: the Bitcoin Cash side. Staying on Bitcoin Cash (`local`): what the person receives. */
  bchAsset: BchAssetId
  /** `local` only: the Bitcoin Cash asset the person pays. */
  bchFrom?: BchAssetId
  /** What the person pays, base units. */
  amountIn: string
  /** Forward NEAR with Base USDC: the person signs an EIP-3009 authorisation and Hashi's relayer pays the gas. */
  gasless?: boolean
  /**
   * Forward NEAR: the person sends the deposit themselves, from an exchange or any wallet, instead of a connected
   * wallet. Hashi never asks a wallet to pay it; it watches NEAR for the deposit. `addresses.stableSide` is the refund
   * address they gave. The quote is FLEX_INPUT, so an amount a little short (an exchange's fee) still swaps.
   */
  selfSend?: boolean
  /** Approvals asked for so far (for the record of what the route really cost the person). */
  approvals: number
  addresses: SwapAddresses
  /** Where the deposit goes: NEAR's deposit address, or THORChain's vault. */
  depositAddress?: string
  /** THORChain only. */
  memo?: string
  router?: string
  /** NEAR's signed quote, kept whole: NEAR asks integrators to keep it to settle disputes. */
  bridgeQuote?: unknown
  /** Out of Bitcoin Cash: when that quote was taken, by this device's clock. An old one is asked for again. */
  bridgeQuotedAt?: number
  depositTx?: string
  /** BCH arriving (forward) or leaving (reverse), and its amount. */
  bchTxid?: string
  bchSats?: string
  /**
   * Forward into plain BCH: the person's coins (`txid:vout`) when the tracker first looked, so the payout is the
   * coin that is new since (lib/engine/payout.ts).
   */
  bchBefore?: string[]
  cauldronTxid?: string
  /**
   * The signed Bitcoin Cash transaction Hashi sent last for this swap (the sale, or the deposit to the bridge), kept
   * so a transaction that seems dropped is sent again as it is: it either goes out, or the network refuses it because
   * its coins are spent, the only proof that it can never happen. Never signed again on a guess.
   */
  sentRaw?: string
  /** The reviewed BCH amount a sale was priced from, kept when the sale overwrites `bchSats` with what it paid. */
  saleBasis?: string
  /**
   * A signed Bitcoin Cash transaction being sent, saved before every send and cleared once the network answers. When
   * it is still here the answer was lost, so nobody knows yet whether it went out. Approving again settles it first:
   * Hashi finds it on the network or sends this same transaction again, and never asks the wallet for a new one,
   * so a lost answer can never turn into a second payment.
   */
  sending?: PendingSend
  /** When a wallet that sends by itself was last asked: the deposit address is looked at before it is asked again. */
  askedAt?: number
  /** The stablecoin payout (reverse). */
  payoutTx?: string
  /** Refunded: what came back, base units of the asset the bridge was paid in (BCH, for a sale). */
  refundedAmount?: string
  /** What actually arrived, base units of the receiving asset, once known. */
  receivedAmount?: string
  /** What the review showed when the person started: base units of the receiving asset, and the timing. */
  quoted?: { amountOut: string; minAmountOut: string; etaSeconds: number; feesUsd?: number }
  /**
   * Forward into PUSD or MUSD in one approval: the bridge pays this swap's own contract, and Hashi trades the BCH
   * with the one-swap trade key (no wallet prompt). `returnTxid` once the BCH went back to the person instead.
   */
  arrival?: { terms: ArrivalTerms; address: string; tradeKey: string; returnTxid?: string }
  /** The person's slippage when they started (100 = 1%): every Cauldron trade and bridge quote is held to it. */
  slippageBps?: number
  status: SwapStatus
  events: SwapEvent[]
}

const PREFIX = 'hashi-swap:'

export async function saveSwap(record: SwapRecord): Promise<void> {
  await set(`${PREFIX}${record.id}`, record)
}

export async function loadSwaps(): Promise<SwapRecord[]> {
  const all = await entries<string, SwapRecord>()
  return all
    .filter(([key]) => typeof key === 'string' && key.startsWith(PREFIX))
    .map(([, value]) => value)
    .sort((a, b) => b.createdAt - a.createdAt)
}

export async function loadSwap(id: string): Promise<SwapRecord | undefined> {
  return get<SwapRecord>(`${PREFIX}${id}`)
}

export async function deleteSwap(id: string): Promise<void> {
  await del(`${PREFIX}${id}`)
}

/** A new version of the record with `status` and one more event. */
export function advance(
  record: SwapRecord,
  status: SwapStatus,
  note: string,
  patch: Partial<SwapRecord> = {},
) {
  const at = Date.now()
  return { ...record, ...patch, status, updatedAt: at, events: [...record.events, { at, status, note }] }
}

/** The record without one optional field (a transaction that turned out never to have happened). */
export function without<K extends keyof SwapRecord>(record: SwapRecord, key: K): SwapRecord {
  const { [key]: _gone, ...rest } = record
  return rest as SwapRecord
}

/**
 * The record with its unanswered send settled as "never went out". A new version, so a check that began before it (here
 * or in another tab) cannot put the old one back.
 */
export function withoutSending(record: SwapRecord, patch: Partial<SwapRecord> = {}): SwapRecord {
  return { ...without(record, 'sending'), ...patch, updatedAt: Date.now() }
}

/** A wallet that sends by itself has been asked, and nobody has seen the payment yet. */
export function isAsked(record: SwapRecord): boolean {
  return record.sending?.outside?.kind === 'asked'
}

/** Such a wallet was asked before, so the deposit address is read again first: until then nothing shows in the wallet. */
export function looksFirst(record: SwapRecord): boolean {
  return record.askedAt !== undefined && !record.sending && record.status === 'quoted'
}

export function isTerminal(record: SwapRecord) {
  return TERMINAL.includes(record.status)
}
