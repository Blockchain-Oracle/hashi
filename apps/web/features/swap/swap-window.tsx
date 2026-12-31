'use client'

import { Alert02Icon, ArrowUpRight01Icon, Wallet01Icon } from '@hugeicons/core-free-icons'
import { useQueryClient } from '@tanstack/react-query'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import Link from 'next/link'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Icon } from '@/components/kit/icon'
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalPopup } from '@/components/kit/modal'
import { StepTimeline } from '@/components/kit/step-timeline'
import { Button } from '@/components/ui/button'
import { DialogDescription } from '@/components/ui/dialog'
import { toastManager } from '@/components/ui/toast'
import { refundText } from '@/features/activity/live-progress'
import { clock, type LiveProgress, liveProgress } from '@/features/activity/progress'
import { SendPanel } from '@/features/activity/send-panel'
import { headline, paySide, receiveSide, secondsLeft, trackerSteps } from '@/features/activity/steps'
import { markAutostart, persistSwap } from '@/features/activity/store'
import { Action, CancelSwap } from '@/features/activity/tracker'
import { type SwapRunner, useSwapRunner } from '@/features/activity/use-swap-runner'
import { WalletMark } from '@/features/wallets/wallet-mark'
import { txUrl } from '@/lib/constants/explorers'
import { ONE_APPROVAL_SALE } from '@/lib/constants/features'
import { tradesOnArrival } from '@/lib/engine/arrival-terms'
import { mayHavePaid, STILL_OPEN } from '@/lib/engine/outside-pay'
import { startSwap } from '@/lib/engine/runner'
import { isAsked, isTerminal, looksFirst, type SwapRecord } from '@/lib/engine/swap'
import { unlockSound } from '@/lib/feedback'
import { displayDecimals, formatShort, formatUsd, shortAddress } from '@/lib/format'
import { Crossing, type CrossingState } from './crossing'
import { Review, type Signer, useSigner } from './review'
import type { Swap } from './use-swap'

/** How long a wallet may stay silent before the window offers a way out. */
const SILENT_MS = 45_000
/** The window's own closing animation, and a little. */
const CLOSE_MS = 300

/**
 * A swap from the last look to the coins landing, in one window: review, the wallet's approval, the crossing, the
 * receipt. Closing it stops nothing (the swap is saved at every step, and a request open in a wallet is remembered), so
 * it can be picked up again from the wallet panel or the activity page.
 */
export function SwapWindow({
  swap,
  open,
  onOpenChange,
  id,
  onStarted,
}: {
  swap: Swap
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The swap this window started, once it has. */
  id: string | undefined
  onStarted: (id: string | undefined) => void
}) {
  const queryClient = useQueryClient()
  const [starting, setStarting] = useState(false)
  const runner = useSwapRunner(id ?? '', { quiet: open })
  // Focus lands on the top of the window, so it opens on the amounts (and Enter never starts a swap by accident).
  const top = useRef<HTMLDivElement>(null)
  const still = useReducedMotion()
  const record = id ? runner.record : undefined

  const start = async ({ gasless }: { gasless: boolean }) => {
    const route = swap.selected
    if (!route || !swap.addresses) return
    unlockSound()
    setStarting(true)
    try {
      const cost = swap.costs[route.provider]
      // A real quote from the provider (NEAR gives a deposit address, THORChain its vault and memo). Nothing moves yet.
      const next = await startSwap(
        {
          provider: route.provider,
          pair: swap.pair,
          amount: route.amountIn,
          slippageBps: swap.slippageBps,
          addresses: swap.addresses,
          // Selling PUSD or MUSD through NEAR: the sale pays NEAR's deposit address in the same transaction.
          oneApproval: ONE_APPROVAL_SALE,
          // Sent from an exchange or any wallet: no wallet signs the deposit, so nothing to make gasless either.
          gasless: gasless && !swap.selfSend,
          ...(swap.selfSend ? { selfSend: true } : {}),
          quoted: {
            amountOut: route.amountOut.toString(),
            minAmountOut: route.minAmountOut.toString(),
            etaSeconds: route.etaSeconds,
            ...(cost ? { feesUsd: cost.totalUsd } : {}),
          },
          // Into PUSD or MUSD: the swap contract holds the trade to the review's "at least" (one approval).
          ...(route.swapContract &&
          route.pair.direction === 'in' &&
          route.pair.bchAsset !== 'BCH' &&
          route.minBridgeSats
            ? { arrival: { minTokens: route.minAmountOut, minBridgeSats: route.minBridgeSats } }
            : {}),
        },
        () => {},
      )
      await persistSwap(queryClient, next)
      markAutostart(next.id)
      onStarted(next.id)
    } catch (error) {
      toastManager.add({
        type: 'error',
        title: 'Could not start the swap',
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setStarting(false)
    }
  }

  const close = () => onOpenChange(false)
  // Back to the form: emptied after a finished swap, as it was after one that did not go. The window keeps showing
  // this swap while it slides away, and lets go of it after.
  const again = () => {
    if (record?.status === 'completed') swap.dispatch({ type: 'amount', value: '' })
    close()
    setTimeout(() => onStarted(undefined), CLOSE_MS)
  }

  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalPopup initialFocus={top} className="sm:max-w-[27rem] sm:rounded-[1.75rem]">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={record ? 'swap' : 'review'}
            initial={still ? false : { opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={still ? { opacity: 0 } : { opacity: 0, x: -24 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="flex min-h-0 flex-auto flex-col"
          >
            {record ? (
              <LiveSwap runner={runner} record={record} onClose={close} onAgain={again} />
            ) : (
              <Review
                swap={swap}
                top={top}
                confirming={starting || id !== undefined}
                onCancel={close}
                onConfirm={(options) => void start(options)}
              />
            )}
          </motion.div>
        </AnimatePresence>
      </ModalPopup>
    </Modal>
  )
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  return now
}

const DONE_IN = (record: SwapRecord) =>
  Math.max(1, Math.round((record.updatedAt - record.createdAt) / 60_000))

/** The swap once it exists: what it needs from the person, or how far across it is, or how it ended. */
function LiveSwap({
  runner,
  record,
  onClose,
  onAgain,
}: {
  runner: SwapRunner
  record: SwapRecord
  onClose: () => void
  onAgain: () => void
}) {
  const signerOf = useSigner()
  const travelling = ['deposit-sent', 'bridging'].includes(record.status)
  // A wallet that sends by itself (EVM, Solana, TON, Bitcoin) is still being asked while its payment is already noted down.
  const asking = runner.busy !== null && runner.busy !== 'check' && (!record.sending || isAsked(record))
  const now = useNow(travelling || asking)

  const pay = paySide(record)
  const receive = receiveSide(record)
  // The deposit is asked of the paying side's wallet; a trade at the end, of the Bitcoin Cash one.
  const signer = signerOf(runner.busy === 'finish' || record.status !== 'quoted' ? 'bch' : pay.chain)
  const over = isTerminal(record)
  const done = record.status === 'completed'
  const trading = (record.status === 'bch-arrived' || record.status === 'swapping') && tradesOnArrival(record)

  const progress = liveProgress(record, runner.bridgeReading, runner.chainReading)
  const left = secondsLeft(record, now)
  const eta = record.quoted?.etaSeconds
  const crossed = travelling && left !== undefined && eta ? 1 - left / eta : trading ? 0.94 : undefined

  const state: CrossingState = done
    ? 'done'
    : over
      ? 'stopped'
      : asking
        ? 'asking'
        : crossed !== undefined
          ? 'moving'
          : 'ready'
  const words = wordsFor({ record, asking, signer, runner, travelling, progress })
  const out = record.receivedAmount ?? record.quoted?.amountOut

  // Paid from an exchange or another wallet: the address to pay is the whole screen until the coins are seen.
  if (record.status === 'quoted' && record.selfSend)
    return (
      <>
        <ModalHeader title={`Send your ${pay.symbol}`}>
          <DialogDescription>Hashi carries on by itself once it arrives.</DialogDescription>
        </ModalHeader>
        <ModalBody className="px-4">
          <SendPanel record={record} />
          <div className="flex justify-center pt-2">
            <CancelSwap runner={runner} />
          </div>
        </ModalBody>
      </>
    )

  return (
    <>
      <ModalHeader title={words.title}>
        <DialogDescription>{words.line}</DialogDescription>
      </ModalHeader>
      <ModalBody className="px-4 pb-4">
        <div className="rounded-[1.6rem] bg-muted px-4 pt-3 pb-4">
          <Crossing
            state={state}
            {...(crossed === undefined ? {} : { crossed })}
            pay={{
              symbol: pay.symbol,
              chain: pay.chain,
              amount: formatShort(BigInt(record.amountIn), pay.decimals, displayDecimals(pay.symbol)),
            }}
            receive={{
              symbol: receive.symbol,
              chain: receive.chain,
              amount: out ? formatShort(BigInt(out), receive.decimals, displayDecimals(receive.symbol)) : '…',
            }}
          >
            {asking ? (
              <WalletMark identity={signer.identity} chain={signer.chain} size={36} />
            ) : travelling ? (
              <Clock left={left} progress={progress} now={now} />
            ) : done ? (
              <span className="text-muted-foreground text-sm">in {DONE_IN(record)} min</span>
            ) : null}
          </Crossing>
        </div>

        {done ? (
          <Receipt record={record} />
        ) : (
          <StepTimeline compact className="mx-2 mt-5" steps={windowSteps(record, now, progress?.title)} />
        )}

        {runner.error && !asking && !(record.sending && runner.error === STILL_OPEN) ? (
          <Notice>
            {runner.error}
            {runner.offer ? (
              <Button variant="secondary" size="sm" className="mt-2.5" onClick={runner.acceptNewPrice}>
                Continue at the new price
              </Button>
            ) : null}
          </Notice>
        ) : null}
        {asking && now - runner.askedAt > SILENT_MS ? (
          <Notice>
            Nothing in {signer.name}? Open it and look for a request from Hashi. If there is none, start over.
            If you already approved, keep waiting.
          </Notice>
        ) : null}
      </ModalBody>

      <Footer
        runner={runner}
        record={record}
        signer={signer}
        asking={asking}
        silent={asking && now - runner.askedAt > SILENT_MS}
        trading={trading}
        onClose={onClose}
        onAgain={onAgain}
      />
    </>
  )
}

/**
 * The steps beside the arch: the clock already runs there and the title names the wallet, so the step under way says
 * only what is happening right now.
 */
function windowSteps(record: SwapRecord, now: number, live: string | undefined) {
  return trackerSteps(record, now).map(({ at, detail, ...step }) => {
    if (step.state !== 'active') return { ...step, ...(at ? { at } : {}), ...(detail ? { detail } : {}) }
    const says = record.status === 'quoted' ? undefined : (live ?? detail)
    return { ...step, ...(says ? { detail: says } : {}) }
  })
}

/**
 * The time left on the route's own estimate; past it, it counts up and says so. A swap waiting for its price counts down
 * to the refund instead, and one on its way back has no time to give.
 */
function Clock({
  left,
  progress,
  now,
}: {
  left: number | undefined
  progress: LiveProgress | undefined
  now: number
}) {
  if (progress?.trouble === 'returning')
    return <span className="text-muted-foreground text-sm">coming back</span>
  if (progress?.trouble === 'price' && progress.refundAt !== undefined)
    return (
      <span role="timer" className="text-center">
        <span className="block text-(--warning) text-amount text-2xl leading-none">
          {clock(Math.max(0, progress.refundAt - now))}
        </span>
        <span className="text-muted-foreground text-xs">for the price to recover</span>
      </span>
    )
  if (left === undefined) return null
  const over = left < 0
  return (
    <span role="timer" className="text-center">
      <span className={`block text-amount text-2xl leading-none ${over ? 'text-(--warning)' : ''}`}>
        {over ? '+' : ''}
        {clock(Math.abs(left) * 1000)}
      </span>
      <span className="text-muted-foreground text-xs">{over ? 'longer than usual' : 'left'}</span>
    </span>
  )
}

function wordsFor({
  record,
  asking,
  signer,
  runner,
  travelling,
  progress,
}: {
  record: SwapRecord
  asking: boolean
  signer: Signer
  runner: SwapRunner
  travelling: boolean
  progress: LiveProgress | undefined
}): { title: string; line: string } {
  const own = headline(record)
  if (asking && looksFirst(record))
    return { title: 'One moment', line: `Making sure nothing went out. ${signer.name} opens next.` }
  if (asking) {
    // THORChain asks an EVM wallet twice for a token: leave to use it, then the deposit itself.
    const last = runner.log.findLast((l) => l.step === 'approve')?.detail ?? ''
    return {
      title: `Approve in ${signer.name}`,
      line: last.startsWith('allow')
        ? 'First of two: let THORChain take the coins.'
        : last.startsWith('depositWithExpiry') && runner.log.some((l) => l.step === 'approved')
          ? 'This one sends them.'
          : 'Nothing leaves your wallet until you do.',
    }
  }
  if (runner.error && record.status === 'quoted' && !record.sending)
    return mayHavePaid(runner.error)
      ? { title: 'Not sure yet', line: 'Your payment may be on its way.' }
      : { title: 'Not sent', line: 'Your coins have not moved.' }
  if (travelling && progress?.trouble)
    return { title: progress.title, line: [progress.note, refundText(progress, record)].join(' ').trim() }
  if (travelling) return { title: 'On its way', line: own.close }
  if (record.status === 'completed') return { title: 'Done', line: own.close }
  // Why it came back; that it did is the last step below.
  if (record.status === 'refunded')
    return { title: own.title, line: [sentence(record.events.at(-1)?.note), own.close].join(' ').trim() }
  return { title: own.title, line: own.close }
}

const sentence = (text = '') => (text && !/[.!?]$/.test(text) ? `${text}.` : text)

function Notice({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="mt-4 flex items-start gap-2 rounded-2xl bg-(--warning)/10 p-3 text-sm">
      <Icon icon={Alert02Icon} className="mt-0.5 shrink-0 text-(--warning)" />
      <div>{children}</div>
    </div>
  )
}

/** What the arch does not already say: where it landed, the proof, and what it cost. */
function Receipt({ record }: { record: SwapRecord }) {
  const receive = receiveSide(record)
  const to =
    record.direction === 'out'
      ? record.addresses.stableSide
      : record.bchAsset === 'BCH'
        ? record.addresses.bchPlain
        : record.addresses.bchToken
  const tx = record.payoutTx ?? record.cauldronTxid ?? record.bchTxid
  const row = 'flex min-h-11 items-center justify-between gap-4'
  return (
    <dl className="mx-2 mt-3 flex flex-col divide-y divide-border text-sm">
      {to ? (
        <div className={row}>
          <dt className="text-muted-foreground">Landed at</dt>
          <dd className="font-mono" title={to}>
            {shortAddress(to, 6, 4)}
          </dd>
        </div>
      ) : null}
      {tx ? (
        <div className={row}>
          <dt className="text-muted-foreground">Transaction</dt>
          <dd>
            <a
              href={txUrl(receive.chain, tx)}
              target="_blank"
              rel="noreferrer"
              className="thumb-area flex items-center gap-1 font-mono transition-colors hover:text-primary"
            >
              {shortAddress(tx, 6, 4)}
              <Icon icon={ArrowUpRight01Icon} size={16} className="text-muted-foreground" />
            </a>
          </dd>
        </div>
      ) : null}
      {record.quoted?.feesUsd === undefined ? null : (
        <div className={row}>
          <dt className="text-muted-foreground">Fees</dt>
          <dd className="font-mono">{formatUsd(Math.max(0, record.quoted.feesUsd))}</dd>
        </div>
      )}
    </dl>
  )
}

function Footer({
  runner,
  record,
  signer,
  asking,
  silent,
  trading,
  onClose,
  onAgain,
}: {
  runner: SwapRunner
  record: SwapRecord
  signer: Signer
  asking: boolean
  silent: boolean
  trading: boolean
  onClose: () => void
  onAgain: () => void
}) {
  const details = (
    <Button
      variant="soft"
      size="xl"
      nativeButton={false}
      render={<Link href={`/activity/${record.id}`} onClick={onClose} />}
    >
      Details
    </Button>
  )
  const pair = 'grid grid-cols-[auto_1fr] gap-2'
  // Walking away from a swap nothing was sent for closes it, so it does not wait in Activity.
  const leave = () => {
    if (runner.canCancel) runner.cancel()
    onAgain()
  }

  if (asking) {
    const app = signer.identity?.app
    if (!app && !silent) return null
    return (
      <ModalFooter className="flex flex-col gap-2">
        {app ? (
          <Button size="xl" nativeButton={false} render={<a href={app}>Open {signer.name}</a>}>
            <Icon icon={Wallet01Icon} />
            Open {signer.name}
          </Button>
        ) : null}
        {silent ? (
          <Button variant="soft" size="xl" onClick={leave}>
            Start over
          </Button>
        ) : null}
      </ModalFooter>
    )
  }
  if (record.status === 'completed')
    return (
      <ModalFooter className={pair}>
        {details}
        <Button size="xl" onClick={onAgain}>
          Done
        </Button>
      </ModalFooter>
    )
  if (isTerminal(record))
    return (
      <ModalFooter className={pair}>
        {details}
        <Button size="xl" onClick={onAgain}>
          Try again
        </Button>
      </ModalFooter>
    )
  if (record.status === 'deposit-sent' || record.status === 'bridging' || trading)
    return (
      <ModalFooter className={pair}>
        {details}
        <Button variant="secondary" size="xl" onClick={onClose}>
          Close
        </Button>
      </ModalFooter>
    )
  // Declined, or a wallet to bring back first: the same button the swap's page shows.
  if (runner.error && record.status === 'quoted' && !record.sending && connected(runner, record))
    return (
      <ModalFooter className={pair}>
        <Button variant="soft" size="xl" onClick={leave}>
          Back
        </Button>
        <Button size="xl" onClick={runner.deposit}>
          Try again
        </Button>
      </ModalFooter>
    )
  return (
    <ModalFooter className="[&_button]:w-full">
      <Action runner={runner} record={record} />
    </ModalFooter>
  )
}

function connected(runner: SwapRunner, record: SwapRecord): boolean {
  return record.direction === 'in' ? runner.outsideConnected : runner.bchConnected
}
