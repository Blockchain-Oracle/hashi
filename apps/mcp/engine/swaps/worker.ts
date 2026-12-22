// The worker: every few seconds, each running swap takes one step with hashi.cash's own runner: the end of a quote
// nobody paid (expireIfStale), the bridge's progress (checkBridge), and the trade on arrival (finishArrival). Each
// step reads the saved record and saves the next, so a swap keeps going after the chat closes and across restarts.

import { countsBlocks, readDepositChain } from '../../../web/features/activity/chain-reading'
import { type ChainReading, type LiveProgress, liveProgress } from '../../../web/features/activity/progress'
import { ArrivalWaiting, finishArrival } from '../../../web/lib/engine/arrival'
import { payableUntil } from '../../../web/lib/engine/expiry'
import { type BridgeReading, checkBridge, expireIfStale } from '../../../web/lib/engine/runner'
import { advance, isTerminal } from '../../../web/lib/engine/swap'
import { settleBroadcast } from './bch-wallet'
import { checkThorDeposit } from './deposit'
import { type CardRecord, isFinished, logFor, messageOf } from './record'
import { exclusive, isLocked, loadRunning, loadSwap, pruneFinished, runningSwaps, saveSwap } from './store'

const TICK_MS = 8_000
/** Swaps stepped at once: each step may call a bridge, Electrum and Cauldron. */
const AT_ONCE = 6
/** A step slower than this stops holding up the others (it keeps its swap's lock until it ends). */
const STEP_PATIENCE_MS = 45_000
/** How often finished swaps past their keep time are removed. */
const PRUNE_MS = 6 * 60 * 60_000

/** Why a swap is waiting right now (prices under its floor, or its BCH not seen yet), for the card. */
const waiting = new Map<string, string>()

/**
 * What each running swap's bridge and the Bitcoin Cash chain last said, read at every step: the card's live panel
 * (who has the swap, the countdown, the blocks) is hashi.cash's own liveProgress over them.
 */
const readings = new Map<string, BridgeReading>()
const chains = new Map<string, ChainReading>()
export const progressOf = (record: CardRecord): LiveProgress | undefined =>
  liveProgress(record, readings.get(record.id), chains.get(record.id))

/** A swap that's over (done, refunded, its BCH returned) or gone keeps nothing in memory. */
function forget(id: string) {
  readings.delete(id)
  chains.delete(id)
  waiting.delete(id)
}
const CHECKING =
  'Hashi is checking whether your last payment went out. Nothing more is asked of your wallet meanwhile.'
export const waitingNote = (id: string) => waiting.get(id)

/** One step for one swap. A swap being written already (a step still running, a deposit, a cancel) waits a tick. */
export async function step(id: string): Promise<void> {
  if (isLocked(id)) return
  await exclusive(id, () => stepNow(id))
}

async function stepNow(id: string): Promise<void> {
  const log = logFor(id)
  try {
    const record = await loadSwap(id)
    if (!record || isFinished(record)) return forget(id)
    let next: CardRecord = record

    // The chain's blocks around a BCH deposit are read on their own, so a bridge that doesn't answer never freezes them.
    if (countsBlocks(next)) {
      const chain = await readDepositChain(next.bchTxid).catch(() => undefined)
      if (chain) chains.set(id, chain)
    }

    // THORChain follows the transaction itself: trust a deposit only once it's seen to be this swap's
    // (into Bitcoin Cash; out of it, the server built and sent the BCH payment itself).
    if (
      next.direction === 'in' &&
      next.provider === 'thorchain' &&
      next.status === 'deposit-sent' &&
      !next.depositChecked
    ) {
      const check = await checkThorDeposit(next)
      if (check === 'pending') return
      if (check === 'mismatch') {
        const { depositTx: _, ...unpaid } = next
        log('deposit', `transaction ${next.depositTx} is not this swap's THORChain deposit`)
        await saveSwap(advance(unpaid, 'quoted', "That transaction isn't this swap's deposit"))
        return
      }
      next = { ...next, depositChecked: true }
    }

    // A payment out of Bitcoin Cash whose broadcast reply was lost (a restart, the card closed): settle that same one.
    // While that can't be known, the swap stays as it is: never expired as "nothing sent".
    if (next.broadcasting && next.status === 'quoted') {
      const settled = await settleBroadcast(next, log)
      if (!settled) {
        waiting.set(id, CHECKING)
        return
      }
      if (waiting.get(id) === CHECKING) waiting.delete(id)
      next = settled
    }
    // Watched for as long as its address can be paid, past the time the card asks a wallet to pay (deposit.ts).
    if (next.status === 'quoted') next = await expireIfStale(next, Date.now(), log, payableUntil(next))
    if (!isTerminal(next) && ['quoted', 'deposit-sent', 'bridging'].includes(next.status))
      next = await checkBridge(next, log, (reading) => readings.set(id, reading))
    // A deposit arrived after all: the cancel no longer stands.
    if (next.cancelledAt && next.status !== 'quoted' && next.status !== 'expired') {
      const { cancelledAt: _, ...resumed } = next
      next = advance(resumed, next.status, 'A deposit arrived after the cancel: the swap runs on')
    }
    if (next.status === 'bch-arrived' && next.arrival && !next.arrival.returnTxid) {
      try {
        next = await finishArrival(next, log)
        waiting.delete(id)
      } catch (error) {
        if (!(error instanceof ArrivalWaiting)) throw error
        waiting.set(id, error.message)
      }
    }
    if (next !== record) await saveSwap(next)
    if (isFinished(next)) forget(id)
  } catch (error) {
    log('error', messageOf(error))
  }
}

const patiently = (work: Promise<void>) =>
  Promise.race([work, new Promise<void>((resolve) => setTimeout(resolve, STEP_PATIENCE_MS).unref())])

async function tick() {
  const ids = runningSwaps()
  for (let i = 0; i < ids.length; i += AT_ONCE) {
    await Promise.all(ids.slice(i, i + AT_ONCE).map((id) => patiently(step(id))))
  }
}

let started = false
export async function startWorker() {
  if (started) return
  started = true
  await loadRunning()
  let ticking = false
  const run = async () => {
    if (ticking) return
    ticking = true
    try {
      await tick()
    } finally {
      ticking = false
    }
  }
  void run()
  setInterval(() => void run(), TICK_MS).unref()
  setInterval(() => void pruneFinished(), PRUNE_MS).unref()
}
