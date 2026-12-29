'use client'

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toastManager } from '@/components/ui/toast'
import { useBchWallet } from '@/features/wallets/bch-wallet'
import { useOutsideWallets } from '@/features/wallets/outside-wallets'
import { holdRelay, WalletSignError } from '@/lib/bch/ask-wallet'
import { BroadcastRefused } from '@/lib/bch/electrum'
import { BCH_ASSETS } from '@/lib/constants/assets'
import { CHAINS, connects } from '@/lib/constants/chains'
import {
  ARRIVAL_COINS_REFRESH_MS,
  ARRIVAL_PRICE_RETRY_MS,
  ARRIVAL_RETRY_MS,
  ASKED_CHECK_MS,
  CHAIN_READ_MS,
  STATUS_POLL_MS,
} from '@/lib/constants/limits'
import { ArrivalWaiting, contractCoins, finishArrival, returnArrival } from '@/lib/engine/arrival'
import { tradesOnArrival } from '@/lib/engine/arrival-terms'
import { cancellable } from '@/lib/engine/expiry'
import {
  type BchSide,
  type BridgeReading,
  checkBridge,
  expireIfStale,
  finishOnCauldron,
  followDeposit,
  nextStep,
  PriceMovedError,
  quoteDeadline,
  sendDeposit,
  settlePending,
} from '@/lib/engine/runner'
import {
  advance,
  CANCELLED_NOTE,
  isAsked,
  loadSwap,
  type SwapRecord,
  type SwapStatus,
  withoutSending,
} from '@/lib/engine/swap'
import { celebrate } from '@/lib/feedback'
import { saidNo } from '@/lib/said-no'
import { type Accept, type AskKind, alone, askOf, setAsk, useAsk } from './asks'
import { countsBlocks, readDepositChain } from './chain-reading'
import { persistChecked, persistStep, persistSwap, showSwap, takeAutostart, useSwapRecord } from './store'

export interface RunLog {
  /** When it last happened. */
  at: number
  step: string
  detail: string
  /** How many times in a row the same line came up (a status check retried every few seconds). */
  repeats: number
}

/** The bridge's status could not be read: since when, and the last reason. */
export interface StatusTrouble {
  since: number
  message: string
}

/** How each browser says a request never got an answer (Chrome, Safari, Firefox, React Native). */
const UNREACHABLE = /failed to fetch|load failed|networkerror|network request failed/i

const CANCELLED = CANCELLED_NOTE

/**
 * What went wrong, in the words people see. "You declined" only when a wallet said the person said no: before, any
 * message with "reject" or "cancel" read that way, so a signed Bitcoin Cash transaction the network refused
 * ("rejected by network rules") told someone who had just approved that they had declined.
 */
function friendly(error: unknown): string {
  // Already worded where the wallet was asked: lib/bch/ask-wallet.ts, lib/solana/ask-wallet.ts, features/wallets.
  if (error instanceof WalletSignError) return error.message
  if (error instanceof BroadcastRefused) {
    if (error.uncertain)
      return 'The connection dropped while sending, so Hashi cannot tell yet whether it went out. Your approval is saved: tap Approve again in a minute and Hashi checks, sending the same transaction if it is still needed. Your wallet is not asked again, so it cannot be paid twice.'
    return error.coinGone
      ? 'The network refused the transaction because a coin it spends was already spent (for a Cauldron trade, a pool traded while you were approving). Nothing was sent. Try again at the current price.'
      : `The network refused the transaction: ${error.message}. Nothing was sent.`
  }
  const message = error instanceof Error ? error.message : String(error)
  // Solflare set to devnet says no here too: Solana's wallet standard has no request to switch network.
  if (saidNo(error)) return 'You declined in your wallet. Nothing was sent.'
  if (/insufficient funds|exceeds balance/i.test(message))
    return 'Not enough balance (or gas) for this deposit.'
  return message
}

const ANNOUNCE: Partial<
  Record<
    SwapStatus,
    (r: SwapRecord) => { type: 'success' | 'info' | 'error'; title: string; description: string }
  >
> = {
  'deposit-sent': () => ({
    type: 'info',
    title: 'Deposit sent',
    description: 'The bridge will pick it up shortly.',
  }),
  'bch-arrived': (r) =>
    tradesOnArrival(r)
      ? {
          type: 'info',
          title: 'BCH arrived',
          description: `Turning it into ${r.bchAsset} now, with no approval needed.`,
        }
      : {
          type: 'info',
          title: 'BCH arrived',
          description: `One approval in your Bitcoin Cash wallet turns it into ${r.bchAsset}.`,
        },
  completed: (r) => ({
    type: 'success',
    title: 'Swap complete',
    description:
      r.direction === 'out' && r.stable
        ? `${r.stable.symbol} is on its way to your wallet.`
        : `${r.bchAsset === 'BCH' ? 'BCH' : BCH_ASSETS[r.bchAsset].name} is in your wallet.`,
  }),
  refunded: () => ({ type: 'error', title: 'Refunded', description: 'The bridge returned your deposit.' }),
  failed: () => ({ type: 'error', title: 'Swap failed', description: 'Open the swap for details.' }),
  expired: (r) =>
    r.events.at(-1)?.note === CANCELLED
      ? { type: 'info', title: 'Swap cancelled', description: 'Nothing was sent.' }
      : {
          type: 'info',
          title: 'Quote expired',
          description: 'Nothing was sent. Start again for a fresh quote.',
        },
}

/**
 * Drives one saved swap: the deposit (one or two wallet approvals), a status check with the bridge every 5 s while
 * it works, and the Cauldron finish for PUSD and MUSD. Every step saves the record first, so closing the tab at
 * any point loses nothing; reopening the swap picks up at the same step. `quiet`: the swap's own window is open and says
 * each state itself, so no toast repeats it.
 */
export function useSwapRunner(id: string, { quiet = false }: { quiet?: boolean } = {}) {
  const queryClient = useQueryClient()
  const query = useSwapRecord(id)
  const record = query.data ?? undefined
  const outside = useOutsideWallets()
  const { wc, scan, receive } = useBchWallet()
  const { busy, since, error, offer } = useAsk(id)
  const setError = useCallback((message: string | null) => setAsk(id, { error: message }), [id])
  const [log, setLog] = useState<RunLog[]>([])
  const [statusTrouble, setStatusTrouble] = useState<StatusTrouble | null>(null)
  /** A swap contract's trade that cannot go yet: the BCH is not visible there, or prices sit under the floor. */
  const [arrivalWait, setArrivalWait] = useState<{ reason: 'coin' | 'price'; message: string } | null>(null)
  const arriving = useRef(false)
  /**
   * The swap whose cancel is checking with NEAR right now (a ref, so a deposit started in the same moment sees it). By
   * id: the swap window can already be on the next swap.
   */
  const cancellingRef = useRef<string | null>(null)
  /** When prices last sat under the floor: the next try waits ARRIVAL_PRICE_RETRY_MS. */
  const priceWaitAt = useRef(0)

  // What the swap contract holds right now, read from the chain: the way out ("Send the BCH to my wallet") is
  // offered whenever there is BCH there, whatever the bridge's status says, after a trade or a return too.
  const arrival = record?.arrival
  const contractQuery = useQuery({
    queryKey: ['arrival-coins', arrival?.address],
    queryFn: async () =>
      arrival ? (await contractCoins(arrival)).reduce((sum, c) => sum + c.value, 0n) : 0n,
    enabled: Boolean(arrival) && record?.status !== 'quoted',
    refetchInterval: ARRIVAL_COINS_REFRESH_MS,
  })
  const checking = useRef(false)
  /** The bridge's answer at its last status check (the tracker's live progress reads it). */
  const [bridgeReading, setBridgeReading] = useState<BridgeReading | null>(null)

  // Coming out through NEAR: NEAR takes the BCH deposit after a number of blocks, so the tracker counts them live.
  const chainQuery = useQuery({
    queryKey: ['bch-deposit-blocks', record?.bchTxid],
    queryFn: () => readDepositChain(record?.bchTxid as string),
    enabled: countsBlocks(record),
    refetchInterval: CHAIN_READ_MS,
  })
  const lastStatus = useRef<{ id: string; status: SwapStatus } | undefined>(undefined)

  // Another swap in the same window: what was read about the last one goes with it.
  const [shownId, setShownId] = useState(id)
  if (shownId !== id) {
    setShownId(id)
    setLog([])
    setStatusTrouble(null)
    setArrivalWait(null)
    setBridgeReading(null)
  }

  const push = useCallback((step: string, detail: string) => {
    setLog((entries) => {
      const last = entries.at(-1)
      // The same line again (a retry every few seconds) counts up instead of filling the log.
      if (last && last.step === step && last.detail === detail) {
        return [...entries.slice(0, -1), { ...last, at: Date.now(), repeats: last.repeats + 1 }]
      }
      return [...entries.slice(-80), { at: Date.now(), step, detail, repeats: 1 }]
    })
  }, [])

  // The wallet's coins for a signature, read fresh: a step that just spent coins (a sale before its send) must not
  // be handed them again. The read is one round trip on most wallets (lib/bch/wallet.ts).
  const bch: BchSide | undefined =
    wc.manager && receive
      ? { manager: wc.manager, receive, coins: async () => (await scan.refetch()).data?.utxos ?? [] }
      : undefined

  const run = useCallback(
    async (kind: AskKind, step: (saved: SwapRecord) => Promise<SwapRecord>) => {
      // One request at a time for a swap, wherever it is shown: a second one could be approved too.
      if (!record || askOf(id).busy) return
      setAsk(id, { busy: kind, since: Date.now(), error: null, offer: null })
      // The whole step keeps the wallet's relay open, both approvals of a sale-then-send included: the person may be
      // in their wallet app (this page hidden) from the first signature to the second.
      const release = holdRelay()
      try {
        await alone(id, async () => {
          // What is saved, not what this page last read: the swap may have been paid in another tab since.
          const saved = (await loadSwap(id)) ?? record
          if (saved.status !== record.status) await showSwap(queryClient, saved)
          else await persistStep(queryClient, await step(saved))
        })
      } catch (e) {
        // Cancelled while the wallet was still asking: a no from the wallet is old news by now.
        if (queryClient.getQueryData<SwapRecord>(['swaps', id])?.status === 'expired') return
        const message = friendly(e)
        // The wallet's or the relay's own words go in the log beside the plain sentence, for anyone tracing it.
        if (e instanceof WalletSignError && e.detail) push('wallet', e.detail)
        push('error', message)
        setAsk(id, {
          error: message,
          offer: e instanceof PriceMovedError ? { kind, accept: { stage: e.stage, floor: e.floor } } : null,
        })
      } finally {
        release()
        setAsk(id, { busy: null })
      }
    },
    [id, record, queryClient, push],
  )

  // Between a sale's two approvals the record is saved, so closing the tab there resumes after the sale.
  const checkpoint = useCallback((next: SwapRecord) => persistStep(queryClient, next), [queryClient])
  /** Closed while its wallet was still asking (the cancel button). */
  const ended = useCallback(
    () => queryClient.getQueryData<SwapRecord>(['swaps', id])?.status === 'expired',
    [queryClient, id],
  )

  const deposit = useCallback(
    (accept?: Accept) => {
      // Never while a cancel is checking with NEAR: the swap could be closed under a deposit being signed.
      if (!record || cancellingRef.current === record.id) return
      void run('deposit', (saved) =>
        sendDeposit(saved, { bch, ...outside.sides }, push, {
          checkpoint,
          ended,
          ...(accept ? { accept } : {}),
        }),
      )
    },
    [record, run, bch, outside.sides, push, checkpoint, ended],
  )

  const finish = useCallback(
    (accept?: Accept) => {
      if (!record) return
      if (!bch) {
        setError('Connect the Bitcoin Cash wallet that received the BCH.')
        return
      }
      void run('finish', (saved) =>
        finishOnCauldron(saved, bch, push, { checkpoint, ...(accept ? { accept } : {}) }),
      )
    },
    [record, run, bch, push, checkpoint, setError],
  )

  /**
   * Settles a send whose answer was lost. It needs no wallet: it finds the transaction on the network or sends the
   * same one again, and never asks for a new signature.
   */
  const settle = useCallback(() => {
    if (!record?.sending) return
    void run('check', (saved) => settlePending(saved, { checkpoint }, push))
  }, [record, run, checkpoint, push])

  /** Swap contract: send the BCH to the wallet now instead (the trade key's `release`), to finish by hand. */
  const releaseToWallet = useCallback(() => {
    if (!record) return
    // Never at the same moment as an automatic trade attempt: both would spend the same coin.
    if (arriving.current) {
      setError('Hashi is trying the trade right now. Try again in a few seconds.')
      return
    }
    arriving.current = true
    void run('finish', (saved) => returnArrival(saved, push)).finally(() => {
      arriving.current = false
      void queryClient.invalidateQueries({ queryKey: ['arrival-coins', record.arrival?.address] })
    })
  }, [record, run, push, queryClient, setError])

  /**
   * Close a swap that sent nothing, instead of waiting for its quote to run out (`cancellable`). One paid from another
   * network can be closed while its wallet is still asking (the request may be lost, or behind another window): were it
   * approved later, the swap comes back by itself, here or in `useExpirySweep`.
   */
  const [cancellingId, setCancellingId] = useState<string | null>(null)
  const cancelling = cancellingId === id
  const closable = Boolean(
    record && cancellable(record) && (busy === null || (busy === 'deposit' && record.direction === 'in')),
  )
  const cancel = useCallback(async () => {
    if (!record || !closable || cancellingRef.current === record.id) return
    cancellingRef.current = record.id
    setCancellingId(record.id)
    try {
      let saved = (await loadSwap(record.id)) ?? record
      if (cancellable(saved) && saved.direction === 'in') {
        const paid = await followDeposit(saved, push)
        if (paid !== saved) {
          await persistSwap(queryClient, paid)
          setError('Not cancelled: your deposit is already on its way, so the swap carries on.')
          return
        }
        saved = (await loadSwap(record.id)) ?? saved
      }
      // Paid in another tab, or approved while NEAR was answering: that swap is already on its way.
      if (!cancellable(saved)) {
        await showSwap(queryClient, saved)
        return
      }
      setError(null)
      // A wallet left asking can still pay: its address stays watched (`landedIfPaid`).
      const closed = withoutSending(saved, isAsked(saved) ? { askedAt: Date.now() } : {})
      await persistSwap(queryClient, advance(closed, 'expired', CANCELLED))
    } catch (e) {
      setError(`Not cancelled: ${friendly(e)}`)
    } finally {
      if (cancellingRef.current === record.id) cancellingRef.current = null
      setCancellingId((current) => (current === record.id ? null : current))
    }
  }, [record, closable, queryClient, setError, push])

  /** Go ahead at the new price the last attempt reported. */
  const acceptNewPrice = useCallback(() => {
    if (!offer) return
    if (offer.kind === 'deposit') deposit(offer.accept)
    else finish(offer.accept)
  }, [offer, deposit, finish])

  // A swap that has moved nothing ends as expired when its quote runs out, while this page is open too.
  useEffect(() => {
    if (!record) return
    const deadline = quoteDeadline(record)
    if (deadline === undefined) return
    const expire = async () => {
      const next = await expireIfStale(record, Date.now(), push).catch(() => record)
      await persistChecked(queryClient, record, next)
    }
    const wait = deadline - Date.now()
    if (wait <= 0) {
      void expire()
      return
    }
    const timer = setTimeout(() => void expire(), Math.min(wait + 1_000, 2_147_483_647))
    return () => clearTimeout(timer)
  }, [record, queryClient, push])

  // A swap just started from the review asks the wallet right away; one reopened later waits for a click. One the
  // person sends themselves asks no wallet: the status checks below watch NEAR for it.
  useEffect(() => {
    if (record?.status === 'quoted' && !record.selfSend && takeAutostart(record.id)) deposit()
  }, [record, deposit])

  // Paid from another network with the answer lost: looked for by itself until it is found, or can no longer
  // happen and the wallet may be asked again.
  useEffect(() => {
    if (!record?.sending?.outside || busy !== null) return
    let checkingNow = false
    const tick = async () => {
      if (checkingNow) return
      checkingNow = true
      try {
        const settled = await settlePending(
          record,
          { checkpoint: (next) => persistChecked(queryClient, record, next) },
          push,
        )
        if (settled !== record) setError(null)
      } catch {
        // Still open, or its network is out of reach: the same question again in a moment.
      } finally {
        checkingNow = false
      }
    }
    const timer = setInterval(() => void tick(), ASKED_CHECK_MS)
    return () => clearInterval(timer)
  }, [record, busy, queryClient, push, setError])

  // While the bridge works: one status check at a time, every 5 s, until an end state.
  useEffect(() => {
    if (!record || nextStep(record) !== 'wait') return
    let stopped = false
    const tick = async () => {
      if (checking.current) return
      checking.current = true
      try {
        const next = await checkBridge(record, push, (reading) => {
          if (!stopped) setBridgeReading(reading)
        })
        if (!stopped) setStatusTrouble(null)
        if (!stopped) await persistChecked(queryClient, record, next)
      } catch (e) {
        // A phone suspends a hidden page's network (the person switched to their wallet to watch for the coins):
        // nothing is wrong there, so nothing is logged, and the check runs again the moment the page is back.
        if (document.visibilityState === 'hidden') return
        const message = e instanceof Error ? e.message : String(e)
        push(
          'status',
          UNREACHABLE.test(message)
            ? 'could not reach NEAR Intents, retrying'
            : `check failed, retrying: ${message}`,
        )
        // Kept as state, so the tracker can say plainly that it cannot read the bridge (not that the bridge is slow).
        if (!stopped) setStatusTrouble((t) => ({ since: t?.since ?? Date.now(), message }))
      } finally {
        checking.current = false
      }
    }
    void tick()
    const timer = setInterval(() => void tick(), STATUS_POLL_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void tick()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      stopped = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [record, queryClient, push])

  // Swap contract: once the BCH has landed, trade it with no approval; retry while it is not visible or prices sit
  // under the floor (after the refund time, finishArrival sends it back to the wallet instead).
  useEffect(() => {
    if (!record || nextStep(record) !== 'finish' || !tradesOnArrival(record)) return
    let stopped = false
    const tick = async () => {
      if (arriving.current) return
      if (Date.now() - priceWaitAt.current < ARRIVAL_PRICE_RETRY_MS) return
      arriving.current = true
      try {
        const next = await finishArrival(record, push)
        // Saved even if this page moved on meanwhile: a trade or a return that went out must never be forgotten.
        await persistSwap(queryClient, next)
        if (!stopped) {
          setArrivalWait(null)
          setError(null)
        }
      } catch (e) {
        if (stopped) return
        if (e instanceof ArrivalWaiting) {
          if (e.reason === 'price') priceWaitAt.current = Date.now()
          setArrivalWait({ reason: e.reason, message: e.message })
        } else {
          const message = friendly(e)
          push('error', message)
          setError(message)
        }
      } finally {
        arriving.current = false
      }
    }
    void tick()
    const timer = setInterval(() => void tick(), ARRIVAL_RETRY_MS)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [record, queryClient, push, setError])

  // Say each new state out loud once: a toast, and the chime and buzz for the moments that matter.
  useEffect(() => {
    if (!record) return
    const previous = lastStatus.current
    lastStatus.current = { id: record.id, status: record.status }
    if (previous?.id !== record.id || previous.status === record.status) return
    const announce = ANNOUNCE[record.status]?.(record)
    if (announce && !quiet) toastManager.add(announce)
    if (record.status === 'completed') celebrate('success')
    // A chime asks for attention only when something is asked of the person (not while a swap contract trades).
    if (['bch-arrived', 'refunded', 'failed'].includes(record.status) && !tradesOnArrival(record)) {
      celebrate('attention')
    }
  }, [record, quiet])

  const outsideKind = record?.stable ? CHAINS[record.stable.chain].kind : undefined
  const paysFrom = outsideKind && connects(outsideKind) ? outsideKind : undefined

  return {
    record,
    loading: query.isLoading,
    missing: query.isSuccess && !query.data,
    busy,
    /** When the wallet was asked (`busy`). */
    askedAt: since,
    error,
    offer: Boolean(offer),
    log,
    statusTrouble,
    /** The bridge's last answer and the Bitcoin Cash chain, read live for the tracker's progress panel. */
    bridgeReading,
    chainReading: chainQuery.data ?? null,
    arrivalWait,
    releaseToWallet,
    /** Sats waiting in the swap contract right now (read from the chain), or 0. */
    contractSats: contractQuery.data ?? 0n,
    deposit: () => deposit(),
    /** Settle a send whose answer was lost (no wallet needed). */
    settle,
    /** Close this swap; only offered while nothing can be moving (see `cancellable`). */
    cancel: () => void cancel(),
    canCancel: closable && !cancelling,
    cancelling,
    finish: () => finish(),
    acceptNewPrice,
    bchConnected: Boolean(bch),
    outsideConnected: Boolean(paysFrom && outside.addresses[paysFrom]),
  }
}

export type SwapRunner = ReturnType<typeof useSwapRunner>
