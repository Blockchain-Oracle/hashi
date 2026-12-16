'use client'

import {
  ArrowDataTransferVerticalIcon,
  InformationCircleIcon,
  Wallet01Icon,
} from '@hugeicons/core-free-icons'
import { useCallback, useState } from 'react'
import { formatUnits, parseUnits } from 'viem'
import { Glow } from '@/components/kit/glow'
import { Icon } from '@/components/kit/icon'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { askOf } from '@/features/activity/asks'
import { useBchWallet } from '@/features/wallets/bch-wallet'
import { NAMESPACE, useEvmWallet } from '@/features/wallets/evm-wallet'
import { coinId, type PickedAsset } from '@/lib/coins'
import { isDollarCoin } from '@/lib/constants/assets'
import type { WalletKind } from '@/lib/constants/chains'
import type { UsdPrices } from '@/lib/engine/costs'
import type { SideAsset } from '@/lib/engine/pair'
import { displayDecimals, formatAmount, formatShort, minimumToShow } from '@/lib/format'
import { AddressWindow } from './address-window'
import { type Preset, Presets, SidePanel } from './asset-panel'
import { PayBy } from './pay-by'
import { RouteList } from './route-list'
import { SettingsPopover } from './settings-popover'
import { SideMenu } from './side-menu'
import { type Side, sidesOf } from './state'
import { StatusPopover } from './status-popover'
import { SwapWindow } from './swap-window'
import { TokenPicker } from './token-picker'
import { type SwapStep, useSwap } from './use-swap'

const PRESET_DOLLARS = [10, 50, 100]
const SHARES = [20, 50]

/** Units cut down to the places shown, so "20%" fills in an amount someone can read. */
function tidy(units: bigint, side: SideAsset): string {
  const places = Math.min(side.decimals, isDollarCoin(side.symbol) ? 2 : 6)
  const step = 10n ** BigInt(side.decimals - places)
  return formatUnits(units >= step ? units - (units % step) : units, side.decimals)
}

/**
 * The quick amounts. With a balance: a fifth, half, all of it. Without one: dollars as they are, or that many dollars'
 * worth of any other coin at its live price.
 */
function presetsFor(side: SideAsset, prices: UsdPrices | undefined, max: bigint | undefined): Preset[] {
  if (max !== undefined)
    return max > 0n
      ? [
          ...SHARES.map((share) => ({
            label: `${share}%`,
            amount: tidy((max * BigInt(share)) / 100n, side),
          })),
          { label: 'Max', amount: formatUnits(max, side.decimals) },
        ]
      : []
  if (isDollarCoin(side.symbol)) return PRESET_DOLLARS.map((d) => ({ label: `$${d}`, amount: String(d) }))
  const price = prices?.[side.symbol]
  if (!price) return []
  return PRESET_DOLLARS.map((d) => {
    const units = parseUnits((d / price).toFixed(side.decimals), side.decimals)
    const shown = minimumToShow(units, side.decimals, side.symbol)
    return {
      label: `$${d}`,
      amount: formatAmount(shown, side.decimals, side.decimals).replace(/,/g, ''),
    }
  })
}

const WALLET_LABEL: Record<WalletKind, string> = { evm: 'an EVM', solana: 'a Solana' }

function pickedKey(asset: PickedAsset) {
  return asset.kind === 'coin' ? coinId(asset.coin) : asset.id
}

/**
 * The swap card: stacked pay and receive panels (an amount goes in on either), the route pick, and the glossy button,
 * on a vermilion glow. Prices appear from the first keystroke; the button walks the person through what is missing,
 * one thing at a time, until the swap's own window takes over (review, approval, crossing, receipt).
 */
export function SwapCard({
  initialQuery,
  syncUrl = true,
}: {
  initialQuery: string
  /** Keep the address bar in step with the swap (off when the card is shown somewhere else, like /dev). */
  syncUrl?: boolean
}) {
  const swap = useSwap(new URLSearchParams(initialQuery), { syncUrl })
  const { state, dispatch, pay, receive, selected, step, balances, prices } = swap
  const evm = useEvmWallet()
  const outsideReturning = swap.wallet !== undefined && evm.returning[swap.wallet] === true
  const bch = useBchWallet()
  const [picker, setPicker] = useState<Side | null>(null)
  const [reviewOpen, setReviewOpen] = useState(false)
  /** The swap the window started, until another one begins. */
  const [started, setStarted] = useState<string>()
  const [asking, setAsking] = useState<'receive' | 'refund' | null>(null)
  // Stable callbacks, so the (memoised) picker skips the re-render on every keystroke.
  const closePicker = useCallback((open: boolean) => {
    if (!open) setPicker(null)
  }, [])
  const pickAsset = useCallback(
    (asset: PickedAsset) => {
      if (picker) dispatch({ type: 'pick', side: picker, asset })
    },
    [picker, dispatch],
  )

  const onSides = sidesOf(state)
  const presets = presetsFor(swap.pay, prices, swap.selfSend ? undefined : swap.max)
  // Dollars stand in for a coin that is not one itself.
  const priceOf = (side: SideAsset) => (isDollarCoin(side.symbol) ? undefined : prices?.[side.symbol])
  const loading =
    Boolean(swap.req) &&
    !selected &&
    (swap.queries.near.isFetching || swap.queries.thorchain.isFetching || swap.queries.cauldron.isFetching)

  const flip = () => {
    const amount =
      state.exact === 'receive'
        ? state.amount
        : selected
          ? formatAmount(selected.amountOut, receive.decimals, displayDecimals(receive.symbol)).replace(
              /,/g,
              '',
            )
          : ''
    dispatch({ type: 'flip', amount })
  }

  return (
    <div className="relative mx-auto w-full max-w-[30rem]">
      <Glow />
      <div className="relative rounded-[2.25rem] border border-border bg-card p-2 shadow-float">
        <div className="flex items-center justify-between py-1.5 pr-1.5 pl-3.5">
          <h2 className="font-medium text-[1.0625rem]">Swap</h2>
          <div className="flex items-center gap-0.5">
            <StatusPopover />
            <SettingsPopover swap={swap} />
          </div>
        </div>

        <SidePanel
          label="You pay"
          id="pay-amount"
          asset={pay}
          typed={state.exact === 'pay' ? state.amount : undefined}
          worked={selected?.amountIn}
          decimals={pay.decimals}
          fraction={displayDecimals(pay.symbol)}
          onAmount={(value) => dispatch({ type: 'amount', value })}
          onPick={() => setPicker('pay')}
          price={priceOf(pay)}
          usd={swap.payUsd}
          loading={loading && state.exact === 'receive'}
          updating={swap.updating}
          corner={<SideMenu swap={swap} side="pay" onAddress={setAsking} />}
          note={
            <span className="flex min-w-0 items-center gap-2">
              {swap.payBalance !== undefined && !swap.selfSend ? (
                <span className="truncate font-mono text-xs max-[22.5rem]:hidden" title="In your wallet">
                  {formatShort(swap.payBalance, pay.decimals, displayDecimals(pay.symbol))}
                </span>
              ) : null}
              {state.amount && swap.max === undefined ? null : (
                <Presets presets={presets} onAmount={(value) => dispatch({ type: 'amount', value })} />
              )}
            </span>
          }
        />

        <div className="relative z-10 -my-[1.15rem] flex justify-center">
          <button
            type="button"
            onClick={flip}
            aria-label="Swap direction"
            className="group flex size-11 items-center justify-center rounded-2xl border-[5px] border-card bg-muted text-foreground transition-colors hover:bg-accent"
          >
            <Icon
              icon={ArrowDataTransferVerticalIcon}
              size={20}
              className="transition-transform duration-300 group-hover:rotate-180"
            />
          </button>
        </div>

        <SidePanel
          label="You receive"
          id="receive-amount"
          asset={receive}
          typed={state.exact === 'receive' ? state.amount : undefined}
          worked={selected?.amountOut}
          decimals={receive.decimals}
          fraction={displayDecimals(receive.symbol)}
          onAmount={(value) => dispatch({ type: 'amount', value, side: 'receive' })}
          onPick={() => setPicker('receive')}
          price={priceOf(receive)}
          usd={swap.receiveUsd}
          loading={loading && state.exact === 'pay'}
          updating={swap.updating}
          corner={<SideMenu swap={swap} side="receive" onAddress={setAsking} />}
          note={
            selected ? (
              <span className="truncate text-xs">
                at least{' '}
                <span className="font-mono">
                  {formatShort(selected.minAmountOut, receive.decimals, displayDecimals(receive.symbol))}
                </span>
              </span>
            ) : null
          }
        />

        {state.notice ? (
          <p
            role="status"
            className="mx-1 mt-3 flex items-start gap-2 rounded-2xl bg-muted px-3 py-2.5 text-foreground/80 text-sm"
          >
            <Icon icon={InformationCircleIcon} className="mt-0.5 shrink-0 text-muted-foreground" />
            {state.notice}
          </p>
        ) : null}

        <div className="px-1 pt-3">
          <RouteList swap={swap} onUseMinimum={(value) => dispatch({ type: 'amount', value })} />
        </div>

        <div className="flex flex-col gap-3 p-1 pt-3">
          <PayBy swap={swap} onAddress={setAsking} />
          <StepButton
            step={step}
            onUseMinimum={(value) => dispatch({ type: 'amount', value })}
            onConnectOutside={(wallet) => evm.connect(NAMESPACE[wallet])}
            onConnectBch={bch.openConnect}
            onAddress={setAsking}
            outsideWaiting={evm.checking ? 'checking' : outsideReturning ? 'restoring' : null}
            bchWaiting={
              bch.checking
                ? 'checking'
                : bch.restoring
                  ? 'restoring'
                  : bch.paired && !bch.receive
                    ? 'reading'
                    : null
            }
            onReview={() => {
              // A wallet still being asked comes back as it was; anything else is a new swap.
              if (!started || !askOf(started).busy) setStarted(undefined)
              setReviewOpen(true)
            }}
          />
        </div>
      </div>

      <TokenPicker
        open={picker !== null}
        onOpenChange={closePicker}
        side={picker ?? 'pay'}
        currentKey={pickedKey(picker === 'receive' ? onSides.receive : onSides.pay)}
        other={picker === 'receive' ? onSides.pay : onSides.receive}
        fallback={state.bchAsset}
        onPick={pickAsset}
        balances={balances}
        prices={prices}
      />
      <AddressWindow swap={swap} purpose={asking} onClose={() => setAsking(null)} />
      <SwapWindow
        swap={swap}
        open={reviewOpen && (started !== undefined || step.kind === 'review')}
        onOpenChange={setReviewOpen}
        id={started}
        onStarted={setStarted}
      />
    </div>
  )
}

const WAITING = { checking: null, restoring: 'Reconnecting to your wallet…', reading: 'Reading your wallet…' }

function WaitingButton({ on }: { on: keyof typeof WAITING }) {
  return (
    <Button
      size="xl"
      variant="secondary"
      disabled
      {...(WAITING[on] ? {} : { 'aria-label': 'Loading your wallet' })}
    >
      <Spinner className="size-4" />
      {WAITING[on]}
    </Button>
  )
}

/** The card's one big button: the first thing missing, or the review. */
export function StepButton({
  step,
  onUseMinimum,
  onConnectOutside,
  onConnectBch,
  onAddress,
  bchWaiting = null,
  outsideWaiting = null,
  onReview,
}: {
  step: SwapStep
  onUseMinimum: (amount: string) => void
  onConnectOutside: (wallet: WalletKind) => void
  onConnectBch: () => void
  onAddress: (purpose: 'receive' | 'refund') => void
  /** Not known yet (first paint), a paired wallet coming back after a refresh, or one whose addresses are being read. */
  bchWaiting?: 'checking' | 'restoring' | 'reading' | null
  /** The same for the wallet on the other network. */
  outsideWaiting?: 'checking' | 'restoring' | null
  onReview: () => void
}) {
  switch (step.kind) {
    case 'enter-amount':
      return (
        <Button size="xl" disabled>
          Enter an amount
        </Button>
      )
    case 'connect-outside':
      if (outsideWaiting) return <WaitingButton on={outsideWaiting} />
      return (
        <Button size="xl" variant="secondary" onClick={() => onConnectOutside(step.wallet)}>
          <Icon icon={Wallet01Icon} />
          Connect {WALLET_LABEL[step.wallet]} wallet
        </Button>
      )
    case 'connect-bch':
      // A paired wallet coming back after a refresh, or whose addresses are still being read, is not asked to connect.
      if (bchWaiting) return <WaitingButton on={bchWaiting} />
      return (
        <Button size="xl" variant="secondary" onClick={onConnectBch}>
          <Icon icon={Wallet01Icon} />
          <span>
            Connect <span className="max-[22.5rem]:hidden">a </span>Bitcoin Cash wallet
          </span>
        </Button>
      )
    case 'needs-recipient':
      return (
        <Button size="xl" variant="secondary" onClick={() => onAddress('receive')}>
          Add the address it goes to
        </Button>
      )
    case 'needs-refund':
      return (
        <Button size="xl" variant="secondary" onClick={() => onAddress('refund')}>
          Add your refund address
        </Button>
      )
    case 'insufficient':
      return (
        <Button size="xl" disabled>
          Not enough {step.symbol}
        </Button>
      )
    case 'insufficient-gas':
      return (
        <Button size="xl" disabled>
          Not enough {step.symbol} for gas on {step.chain}
        </Button>
      )
    case 'needs-bch-fee':
      return (
        <Button size="xl" disabled className="whitespace-normal">
          Needs {formatAmount(step.sats, 8, 5)} BCH for the network fee
        </Button>
      )
    case 'finding':
      return (
        <Button size="xl" disabled>
          <Spinner className="size-4" />
          Finding routes…
        </Button>
      )
    case 'below-minimum':
      return (
        <Button size="xl" variant="secondary" onClick={() => onUseMinimum(step.amount)}>
          Too small. Use {step.amount} {step.symbol}
        </Button>
      )
    case 'no-route':
      return (
        <Button size="xl" disabled className="whitespace-normal">
          {step.message}
        </Button>
      )
    case 'review':
      return (
        <Button size="xl" onClick={onReview}>
          Review swap
        </Button>
      )
  }
}
