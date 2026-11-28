'use client'

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toastManager } from '@/components/ui/toast'
import { useBchWallet } from '@/features/wallets/bch-wallet'
import { useEvmWallet } from '@/features/wallets/evm-wallet'
import { holdRelay, WalletSignError } from '@/lib/bch/ask-wallet'
import { BroadcastRefused } from '@/lib/bch/electrum'
import { BCH_ASSETS } from '@/lib/constants/assets'
import {
  ARRIVAL_COINS_REFRESH_MS,
  ARRIVAL_PRICE_RETRY_MS,
  ARRIVAL_RETRY_MS,
  CHAIN_READ_MS,
  STATUS_POLL_MS,
} from '@/lib/constants/limits'
import { ArrivalWaiting, contractCoins, finishArrival, returnArrival } from '@/lib/engine/arrival'
import { tradesOnArrival } from '@/lib/engine/arrival-terms'
import {
  type BchSide,
  type BridgeReading,
  checkBridge,
  expireIfStale,
  finishOnCauldron,
  nextStep,
  PriceMovedError,
  quoteDeadline,
  type StepOptions,
  sendDeposit,
} from '@/lib/engine/runner'
import { advance, type SwapRecord, type SwapStatus } from '@/lib/engine/swap'
import { celebrate } from '@/lib/feedback'
import { getNearStatus } from '@/lib/providers/near'
import { countsBlocks, readDepositChain } from './chain-reading'
import { persistSwap, takeAutostart, useSwapRecord } from './store'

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

/** The history note of a swap the person cancelled before anything was sent. */
const CANCELLED = 'Cancelled: nothing was sent'

/**
 * Whether a swap can be closed by the person, as far as its record goes. Never once anything went out (a sale, a
 * deposit, a signed transaction kept for re-sending). Never when the person pays from outside Hashi (an exchange
 * may already have sent it). Never on THORChain going in: its vault is shared, so a deposit the page never heard of
 * could not be ruled out. Bitcoin Cash wallets never broadcast (Hashi asks with broadcast: false), so on that side
 * the record is the whole truth; a NEAR deposit address is asked at the moment of the tap.
 */
function cancellable(record: SwapRecord): boolean {
  if (record.status !== 'quoted' || record.selfSend) return false
  if (record.cauldronTxid || record.bchTxid || record.depositTx || record.sentRaw || record.sending)
    return false
  return !(record.direction === 'in' && record.provider === 'thorchain')
}

/** How EVM and Solana wallets say the person said no (viem and wallet adapters word it like this). */
const SAID_NO =
  /user rejected|user denied|rejected the request|request rejected|denied transaction|user cancell?ed/i

/**
 * What went wrong, in the words people see. "You declined" only when a wallet said the person said no: before, any
 * message with "reject" or "cancel" read that way, so a signed Bitcoin Cash transaction the network refused
 * ("rejected by network rules") told someone who had just approved that they had declined.
 */
function friendly(error: unknown): string {
  // The Bitcoin Cash wallet: already worded by lib/bch/ask-wallet.ts (declined, could not sign, unreachable, timeout).
  if (error instanceof WalletSignError) return error.message
  if (error instanceof BroadcastRefused) {
    if (error.uncertain)
      return 'The connection dropped while sending, so Hashi cannot tell yet whether it went out. Your approval is saved: tap Approve again in a minute and Hashi checks, sending the same transaction if it is still needed. Your wallet is not asked again, so it cannot be paid twice.'
    return error.coinGone
      ? 'The network refused the transaction because a coin it spends was already spent (for a Cauldron trade, a pool traded while you were approving). Nothing was sent. Try again at the current price.'
      : `The network refused the transaction: ${error.message}. Nothing was sent.`
  }
  const message = error instanceof Error ? error.message : String(error)
  if (SAID_NO.test(message)) return 'You declined in your wallet. Nothing was sent.'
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

type Accept = NonNullable<StepOptions['accept']>

/**
 * Drives one saved swap: the deposit (one or two wallet approvals), a status check with the bridge every 5 s while
 * it works, and the Cauldron finish for PUSD and MUSD. Every step saves the record first, so closing the tab at
 * any point loses nothing; reopening the swap picks up at the same step.
 */
export function useSwapRunner(id: string) {
  const queryClient = useQueryClient()
  const query = useSwapRecord(id)
  const record = query.data ?? undefined
  const evm = useEvmWallet()
  const { wc, scan, receive } = useBchWallet()
  const [busy, setBusy] = useState<'deposit' | 'finish' | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** After prices moved past the floor: the step to retry and the lower floor it would accept. */
  const [offer, setOffer] = useState<{ kind: 'deposit' | 'finish'; accept: Accept } | null>(null)
  const [log, setLog] = useState<RunLog[]>([])
  const [statusTrouble, setStatusTrouble] = useState<StatusTrouble | null>(null)
  /** A swap contract's trade that cannot go yet: the BCH is not visible there, or prices sit under the floor. */
  const [arrivalWait, setArrivalWait] = useState<{ reason: 'coin' | 'price'; message: string } | null>(null)
  const arriving = useRef(false)
  /** A cancel is checking with NEAR right now (a ref, so a deposit started in the same moment sees it). */
  const cancellingRef = useRef(false)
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
  const lastStatus = useRef<SwapStatus | undefined>(undefined)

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
    async (kind: 'deposit' | 'finish', step: () => Promise<SwapRecord>) => {
      setBusy(kind)
      setError(null)
      setOffer(null)
      // The whole step keeps the wallet's relay open, both approvals of a sale-then-send included: the person may be
      // in their wallet app (this page hidden) from the first signature to the second.
      const release = holdRelay()
      try {
        await persistSwap(queryClient, await step())
      } catch (e) {
        const message = friendly(e)
        // The wallet's or the relay's own words go in the log beside the plain sentence, for anyone tracing it.
        if (e instanceof WalletSignError && e.detail) push('wallet', e.detail)
        push('error', message)
        setError(message)
        if (e instanceof PriceMovedError) setOffer({ kind, accept: { stage: e.stage, floor: e.floor } })
      } finally {
        release()
        setBusy(null)
      }
    },
    [queryClient, push],
  )

  // Between a sale's two approvals the record is saved, so closing the tab there resumes after the sale.
  const checkpoint = useCallback((next: SwapRecord) => persistSwap(queryClient, next), [queryClient])

  const deposit = useCallback(
    (accept?: Accept) => {
      // Never while a cancel is checking with NEAR: the swap could be closed under a deposit being signed.
      if (!record || cancellingRef.current) return
      void run('deposit', () =>
        sendDeposit(record, { bch, solana: { send: evm.sendSolanaToken } }, push, {
          checkpoint,
          ...(accept ? { accept } : {}),
        }),
      )
    },
    [record, run, bch, evm.sendSolanaToken, push, checkpoint],
  )

  const finish = useCallback(
    (accept?: Accept) => {
      if (!record) return
      if (!bch) {
        setError('Connect the Bitcoin Cash wallet that received the BCH.')
        return
      }
      void run('finish', () => finishOnCauldron(record, bch, push, accept ? { accept } : {}))
    },
    [record, run, bch, push],
  )

  /** Swap contract: send the BCH to the wallet now instead (the trade key's `release`), to finish by hand. */
  const releaseToWallet = useCallback(() => {
    if (!record) return
    // Never at the same moment as an automatic trade attempt: both would spend the same coin.
    if (arriving.current) {
      setError('Hashi is trying the trade right now. Try again in a few seconds.')
      return
    }
    arriving.current = true
    void run('finish', () => returnArrival(record, push)).finally(() => {
      arriving.current = false
      void queryClient.invalidateQueries({ queryKey: ['arrival-coins', record.arrival?.address] })
    })
  }, [record, run, push, queryClient])

  /**
   * Close a swap that sent nothing: before, an unpaid swap could only wait for its quote to run out. Offered only
   * where Hashi can be sure nothing is moving (`cancellable`), and checked again with NEAR at the moment of the tap.
   */
  const [cancelling, setCancelling] = useState(false)
  const cancel = useCallback(async () => {
    if (!record || !cancellable(record) || busy || cancellingRef.current) return
    cancellingRef.current = true
    setCancelling(true)
    try {
      // A stablecoin wallet sends the deposit itself, so one may be on its way even though this page never got its
      // hash (the tab closed mid-signature, say). NEAR knows: if it has seen anything, the swap carries on instead.
      if (record.direction === 'in' && record.provider === 'near' && record.depositAddress) {
        const status = await getNearStatus(record.depositAddress)
        if (status.status !== 'PENDING_DEPOSIT') {
          const tx = status.swapDetails.originChainTxHashes[0]?.hash
          await persistSwap(
            queryClient,
            advance(
              record,
              'deposit-sent',
              'NEAR Intents received your deposit',
              tx ? { depositTx: tx } : {},
            ),
          )
          setError(
            'Not cancelled: NEAR Intents has already received a deposit for this swap, so it carries on.',
          )
          return
        }
      }
      await persistSwap(queryClient, advance(record, 'expired', CANCELLED))
    } catch (e) {
      setError(`Not cancelled: ${friendly(e)}`)
    } finally {
      cancellingRef.current = false
      setCancelling(false)
    }
  }, [record, busy, queryClient])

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
      if (next !== record) await persistSwap(queryClient, next)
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
        if (!stopped && next !== record) await persistSwap(queryClient, next)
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
  }, [record, queryClient, push])

  // Say each new state out loud once: a toast, and the chime and buzz for the moments that matter.
  useEffect(() => {
    if (!record) return
    const previous = lastStatus.current
    lastStatus.current = record.status
    if (previous === undefined || previous === record.status) return
    const announce = ANNOUNCE[record.status]?.(record)
    if (announce) toastManager.add(announce)
    if (record.status === 'completed') celebrate('success')
    // A chime asks for attention only when something is asked of the person (not while a swap contract trades).
    if (['bch-arrived', 'refunded', 'failed'].includes(record.status) && !tradesOnArrival(record)) {
      celebrate('attention')
    }
  }, [record])

  return {
    record,
    loading: query.isLoading,
    missing: query.isSuccess && !query.data,
    busy,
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
    /** Close this swap; only offered while nothing can be moving (see `cancellable`). */
    cancel: () => void cancel(),
    canCancel: Boolean(record && cancellable(record) && busy === null && !cancelling),
    cancelling,
    finish: () => finish(),
    acceptNewPrice,
    bchConnected: Boolean(bch),
    stableConnected: Boolean(
      record?.stable && (record.stable.chain === 'solana' ? evm.solanaAddress : evm.evmAddress),
    ),
  }
}

export type SwapRunner = ReturnType<typeof useSwapRunner>
