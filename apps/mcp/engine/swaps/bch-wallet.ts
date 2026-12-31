// A swap out of Bitcoin Cash, paid by the wallet paired on this server (WizardConnect): hashi.cash's own sendDeposit
// builds the transaction from the wallet's coins (the Cauldron sale first for PUSD or MUSD, then the BCH to the
// bridge) and asks the wallet to sign; the person approves on their phone. This runs in the background, so the card's
// call returns at once and the card shows the wallet's prompt; prices that moved come back as a choice, as on
// hashi.cash.
//
// Each signed payment is saved before it is broadcast (record.broadcasting). If the broadcast's reply is lost, the
// next attempt, or the worker, sends that same transaction again: the wallet is never asked to pay twice.

import { binToHex, hash256, hexToBin } from '@bitauth/libauth'
import type { DappConnectionManager } from '@wizardconnect/dapp'
import { satsPaidInTx } from '../../../web/lib/bch/cauldron-trade'
import { broadcast, rawTransaction } from '../../../web/lib/bch/electrum'
import { scanWallet } from '../../../web/lib/bch/wallet'
import { BCH_SEND_FEE_SATS } from '../../../web/lib/constants/fees'
import { bridgeDeadline, quoteDeadline } from '../../../web/lib/engine/expiry'
import {
  type BchSide,
  type FloorStage,
  mayResend,
  PriceMovedError,
  sendDeposit,
} from '../../../web/lib/engine/runner'
import { advance, isTerminal } from '../../../web/lib/engine/swap'
import { submitNearDeposit } from '../../../web/lib/providers/near'
import { pairedWallet } from '../bch-pair'
import { assertCardKey, type CardRecord, type Log, logFor, messageOf, publicMessage } from './record'
import { exclusive, loadSwap, saveSwap } from './store'

/** The wallet's side for the engine: its manager, its receive address, and its coins read fresh for each signature. */
export async function walletSide(manager: DappConnectionManager): Promise<BchSide> {
  const scan = await scanWallet(manager)
  const receive = scan.addresses.find((a) => a.path === 'receive')
  if (!receive) throw new Error('Your Bitcoin Cash wallet has no address yet')
  return { manager, receive, coins: async () => (await scanWallet(manager)).utxos }
}

/** What the wallet is being asked for a swap, for the card: asking, a refusal, or prices that moved. */
export type WalletAsk =
  | { state: 'asking' }
  | { state: 'failed'; message: string }
  | { state: 'moved'; message: string; stage: FloorStage; floor: string }

const asks = new Map<string, WalletAsk>()
export const walletAsk = (id: string) => asks.get(id)

const REFUSED = /reject|denied|cancel|declin/i
const LOST =
  'Hashi couldn’t confirm your last payment went out. Check your wallet: if it sent, this swap still arrives or is refunded; if not, start a new swap.'

/** The wallet's words for "no", and a short public reason for anything else. */
function refusal(error: unknown) {
  return REFUSED.test(messageOf(error))
    ? 'You declined in your wallet. Nothing was sent.'
    : publicMessage(error)
}

const txidOf = (raw: string) => binToHex(hash256(hexToBin(raw)).reverse())
const withoutBroadcast = ({ broadcasting: _, ...rest }: CardRecord): CardRecord => rest

/** A node's answer for a transaction it has never seen (Fulcrum passes on the node's "No such mempool…"). */
const NOT_FOUND = /no such (mempool|blockchain)|not found|unknown transaction/i

/**
 * Whether the network has a transaction (in a block or waiting for one): true, false when a server says it has never
 * seen it, or undefined when no server could be asked.
 */
const onNetwork = (txid: string): Promise<boolean | undefined> =>
  rawTransaction(txid).then(
    () => true,
    (error) => (NOT_FOUND.test(messageOf(error)) ? false : undefined),
  )

/** Until when a kept payment may still go out: the bridge's own deadline for a deposit, the swap's for a sale. */
function sendableUntil(record: CardRecord, stage: 'sale' | 'deposit') {
  return stage === 'deposit' ? (bridgeDeadline(record) ?? quoteDeadline(record)) : quoteDeadline(record)
}

/**
 * A signed payment whose broadcast ended without an answer: finds it on the network, or sends that same transaction
 * again while its price is still good, and records it sent, exactly as the engine would have. Past the quote, a
 * payment the network has never seen is dropped (it never went out and never will). Returns undefined while that
 * can't be known; then nothing more is signed for this swap, and it is never marked expired.
 */
export async function settleBroadcast(record: CardRecord, log: Log): Promise<CardRecord | undefined> {
  const pending = record.broadcasting
  if (!pending) return record
  const txid = txidOf(pending.raw)
  let seen = await onNetwork(txid)
  if (seen === false) {
    const until = sendableUntil(record, pending.stage)
    if (until !== undefined && Date.now() >= until) {
      log('not sent', `${txid} never reached the network and its quote has run out`)
      return withoutBroadcast(record)
    }
    // Too old for the bridge, it isn't sent again, and stays open: only the quote's end proves it never went out.
    if (pending.stage === 'deposit' && !(await mayResend(record, log))) return undefined
    seen = await broadcast(pending.raw).then(
      () => true,
      () => onNetwork(txid),
    )
  }
  if (seen !== true) return undefined
  log('sent', `${txid} (sent again after a lost reply)`)
  const { broadcasting: _, ...rest } = record

  if (pending.stage === 'sale') {
    const proceeds = satsPaidInTx(pending.raw, record.addresses.bchPlain)
    return advance(rest, 'quoted', `Sold ${record.bchAsset} on Cauldron`, {
      cauldronTxid: txid,
      bchSats: (proceeds - BCH_SEND_FEE_SATS).toString(),
      approvals: rest.approvals + 1,
    })
  }
  const depositAddress = record.depositAddress as string
  if (record.provider === 'near') void submitNearDeposit(txid, depositAddress).catch(() => {})
  // The one-approval sale pays the bridge straight from Cauldron: what it paid is what the bridge got.
  const oneApproval = record.bchAsset !== 'BCH' && !record.cauldronTxid
  return advance(rest, 'deposit-sent', 'BCH deposit sent', {
    bchTxid: txid,
    approvals: rest.approvals + 1,
    ...(oneApproval ? { bchSats: satsPaidInTx(pending.raw, depositAddress).toString() } : {}),
  })
}

/** Nothing more to pay: over, cancelled, or the deposit already out. */
const paidOrClosed = (record: CardRecord | undefined) =>
  !record || isTerminal(record) || record.status !== 'quoted' || Boolean(record.cancelledAt || record.bchTxid)

/** The swap as saved, with any payment left broadcasting settled first. Throws when that payment can't be known. */
async function settled(id: string, log: Log): Promise<CardRecord | undefined> {
  const record = await loadSwap(id)
  if (!record?.broadcasting) return record
  const next = await settleBroadcast(record, log)
  if (!next) throw new Error(LOST)
  await saveSwap(next)
  return next
}

/** One attempt: settle what an earlier one left, then the engine's sendDeposit, each payment kept before it goes out. */
async function payOnce(id: string, side: BchSide, log: Log, accept?: { stage: FloorStage; floor: string }) {
  const current = await settled(id, log)
  if (!current || paidOrClosed(current)) return
  try {
    const next = await sendDeposit(current, { bch: side }, log, {
      beforeBroadcast: (stage, raw, record) =>
        saveSwap({ ...(record as CardRecord), broadcasting: { stage, raw, at: Date.now() } }),
      // The sale, saved the moment it is out, so a stop between the two approvals resumes after it.
      checkpoint: (between) => saveSwap(withoutBroadcast(between as CardRecord)),
      ...(accept ? { accept: { stage: accept.stage, floor: BigInt(accept.floor) } } : {}),
    })
    await saveSwap(withoutBroadcast(next as CardRecord))
  } catch (error) {
    // A broadcast that failed after its payment was kept: it may have gone out all the same.
    const after = await settled(id, log)
    if (after && after.status !== 'quoted') return
    throw error
  }
}

/**
 * Asks the paired wallet to pay a swap out of Bitcoin Cash. `accept` is a lower floor the person chose after prices
 * moved (for the stage that refused). One attempt at a time: a second call while the wallet is asked joins the first.
 * The swap is held locked while the wallet decides, so nothing else changes it.
 */
export async function payFromBchWallet(
  id: string,
  key: string,
  pairingId: string,
  accept?: { stage: FloorStage; floor: string },
): Promise<CardRecord> {
  const record = await loadSwap(id)
  if (!record) throw new Error('No such swap')
  assertCardKey(record, key)
  if (record.direction !== 'out')
    throw new Error('This swap is paid from the other network, not from Bitcoin Cash')
  if (paidOrClosed(record)) return record
  if (asks.get(id)?.state === 'asking') return record
  asks.set(id, { state: 'asking' })

  let side: BchSide
  try {
    side = await walletSide(pairedWallet(pairingId).manager)
    if (side.receive.plain !== record.addresses.bchPlain)
      throw new Error(
        'That is a different wallet from the one this swap started with. Connect that one again.',
      )
  } catch (error) {
    asks.delete(id)
    throw error
  }

  const log = logFor(id)
  void exclusive(id, async () => {
    try {
      await payOnce(id, side, log, accept)
      asks.delete(id)
    } catch (error) {
      log('wallet', messageOf(error))
      asks.set(
        id,
        error instanceof PriceMovedError
          ? { state: 'moved', message: error.message, stage: error.stage, floor: error.floor.toString() }
          : { state: 'failed', message: refusal(error) },
      )
    }
  })
  return record
}
