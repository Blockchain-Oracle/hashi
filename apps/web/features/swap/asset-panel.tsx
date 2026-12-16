'use client'

import { ArrowDataTransferVerticalIcon, ArrowDown01Icon } from '@hugeicons/core-free-icons'
import NumberFlow from '@number-flow/react'
import { type ReactNode, useState } from 'react'
import { Icon } from '@/components/kit/icon'
import { AssetOnChain } from '@/components/kit/logos'
import { Skeleton } from '@/components/ui/skeleton'
import type { BchAssetId, OutsideSymbol } from '@/lib/constants/assets'
import { CHAINS, type ChainId } from '@/lib/constants/chains'
import { cleanAmount, formatShort, formatUsd, shortPlaces } from '@/lib/format'
import { cn } from '@/lib/utils'

export interface PanelAsset {
  symbol: OutsideSymbol | BchAssetId
  chain: ChainId
}

/** Coins typed in dollars are worked out to this many places at most: far past a cent on any of them. */
const COIN_PLACES = 8

/** The token button: the asset with its chain badged on, both names, a chevron. */
function TokenButton({ asset, onPick }: { asset: PanelAsset; onPick: () => void }) {
  const network = CHAINS[asset.chain].name
  return (
    <button
      type="button"
      onClick={onPick}
      aria-label={`Choose a coin (now ${asset.symbol} on ${network})`}
      className="flex shrink-0 items-center gap-2.5 rounded-full bg-card py-1.5 pr-3 pl-2 text-left shadow-card ring-1 ring-border transition-[background-color,transform] hover:bg-background active:scale-[0.97]"
    >
      <AssetOnChain asset={asset.symbol} chain={asset.chain} size={32} />
      <span className="flex flex-col">
        <span className="font-medium text-[1.0625rem] leading-tight">{asset.symbol}</span>
        <span className="text-[0.6875rem] text-muted-foreground leading-tight">{network}</span>
      </span>
      <Icon icon={ArrowDown01Icon} className="text-muted-foreground" />
    </button>
  )
}

/**
 * The amount shrinks to fit the room beside the coin button, so a long one (0.00401006 BTC, or any on a small phone)
 * stays whole; never under 16 px, where an iPhone zooms the page into the field. The figures are monospaced, 0.6em each, and `cqw` is this field's own width.
 */
function fit(length: number) {
  return { fontSize: `clamp(1rem, ${(100 / (Math.max(length, 1) * 0.62)).toFixed(2)}cqw, 2.75rem)` }
}

/** A dollar amount in coins at the price on screen, without trailing zeros. */
function coinsFor(dollars: string, price: number, decimals: number): string {
  const value = Number(dollars)
  if (!dollars || !Number.isFinite(value)) return ''
  const text = (value / price).toFixed(Math.min(decimals, COIN_PLACES))
  return text.includes('.') ? text.replace(/\.?0+$/, '') : text
}

/**
 * One side's amount. The side the person typed is a plain field; the other shows what Hashi worked out, rolling as
 * quotes refresh, and becomes the typed side the moment they edit it. With `price`, both read and take dollars.
 */
function AmountField({
  id,
  label,
  typed,
  worked,
  decimals,
  fraction,
  price,
  onAmount,
  loading,
  updating,
}: {
  id: string
  label: string
  /** What the person typed here; undefined when this is the side Hashi works out. */
  typed: string | undefined
  /** This side of the best route, in base units, once priced. */
  worked: bigint | undefined
  decimals: number
  fraction: number
  /** Dollars for one coin: set while the person types in dollars. */
  price: number | undefined
  onAmount: (value: string) => void
  loading: boolean
  updating: boolean
}) {
  // While the worked-out amount is being edited it holds still: a fresh quote never changes it under the cursor.
  const [held, setHeld] = useState<string | null>(null)
  // The dollars as typed, and the coins they came to; once those coins change elsewhere, the dollars follow them.
  const [dollars, setDollars] = useState({ text: '', coins: '' })
  const shown = worked === undefined ? undefined : (Number(worked) / 10 ** decimals) * (price ?? 1)
  const places = price === undefined ? shortPlaces(shown ?? 0, fraction) : 2
  const plain =
    worked === undefined
      ? ''
      : price === undefined
        ? formatShort(worked, decimals, fraction).replace(/,/g, '')
        : (shown as number).toFixed(2)
  const own =
    typed === undefined || price === undefined
      ? typed
      : dollars.coins === typed
        ? dollars.text
        : typed && (Number(typed) * price).toFixed(2)
  const value = own ?? held ?? plain
  const rolling = typed === undefined && held === null && shown !== undefined
  // The size is worked out from the very figures shown: rounded instead, 19.80096 counts as "19.801" and shows "19.8009".
  const format = {
    maximumFractionDigits: places,
    minimumFractionDigits: Math.min(2, places),
    roundingMode: 'trunc',
  } as const
  const size = fit(
    (rolling ? new Intl.NumberFormat('en-US', format).format(shown).length : value.length) +
      (price === undefined ? 0 : 1),
  )
  return (
    <div className="@container relative flex h-[3.3rem] min-w-0 flex-1 items-center">
      {price !== undefined && !rolling ? (
        <span aria-hidden style={size} className={cn('text-amount', !value && 'text-muted-foreground/50')}>
          $
        </span>
      ) : null}
      <input
        id={id}
        aria-label={price === undefined ? label : `${label}, in dollars`}
        inputMode="decimal"
        autoComplete="off"
        spellCheck={false}
        placeholder={loading ? '' : '0'}
        value={value}
        onFocus={(e) => {
          if (typed !== undefined) return
          setHeld(plain)
          e.target.select()
        }}
        onBlur={() => setHeld(null)}
        onChange={(e) => {
          setHeld(null)
          if (price === undefined) return onAmount(e.target.value)
          const text = cleanAmount(e.target.value)
          const coins = coinsFor(text, price, decimals)
          setDollars({ text, coins })
          onAmount(coins)
        }}
        className={cn(
          'h-full w-full min-w-0 bg-transparent text-amount outline-none transition-[font-size] duration-200 placeholder:text-muted-foreground/50',
          rolling && 'text-transparent',
        )}
        style={size}
      />
      {rolling ? (
        <span
          aria-hidden
          className={cn(
            'pointer-events-none absolute inset-0 flex items-center overflow-hidden transition-opacity',
            updating && 'opacity-55',
          )}
        >
          <NumberFlow
            locales="en-US"
            value={shown}
            prefix={price === undefined ? '' : '$'}
            format={format}
            className="text-amount leading-[1.2] transition-[font-size] duration-200"
            style={size}
          />
        </span>
      ) : loading && typed === undefined ? (
        <Skeleton className="pointer-events-none absolute h-10 w-44 max-w-full rounded-xl" />
      ) : null}
    </div>
  )
}

/** A quick amount: "$50", "20%", "Max". */
export interface Preset {
  label: string
  amount: string
}

export function Presets({ presets, onAmount }: { presets: Preset[]; onAmount: (value: string) => void }) {
  return (
    <span className="flex shrink-0 gap-1">
      {presets.map((preset) => (
        <button
          key={preset.label}
          type="button"
          onClick={() => onAmount(preset.amount)}
          className="thumb-area rounded-full bg-card px-2 py-0.5 font-medium text-foreground text-xs shadow-card transition-colors hover:bg-background"
        >
          {preset.label}
        </button>
      ))}
    </span>
  )
}

/**
 * One side of the swap: whose money it is (`corner`, the side's wallet menu), the amount (typed here, or worked out
 * from the other side), the token button, its worth, and what belongs to that side (`note`: the balance and quick
 * amounts to pay, or the least that can arrive).
 */
export function SidePanel({
  label,
  asset,
  id,
  typed,
  worked,
  decimals,
  fraction,
  price,
  usd,
  onAmount,
  onPick,
  loading,
  updating,
  corner,
  note,
}: {
  label: string
  asset: PanelAsset
  id: string
  typed: string | undefined
  worked: bigint | undefined
  decimals: number
  fraction: number
  /** Dollars for one coin, for a coin that is not a dollar itself: the amount can then be typed in dollars. */
  price: number | undefined
  usd: number | undefined
  onAmount: (value: string) => void
  onPick: () => void
  loading: boolean
  updating: boolean
  corner: ReactNode
  note: ReactNode
}) {
  // Remembered per coin, so picking a dollar coin never leaves the field asking for dollars of dollars.
  const [dollarsFor, setDollarsFor] = useState<string | null>(null)
  const inDollars = price !== undefined && dollarsFor === asset.symbol
  const filled = typed ? true : worked !== undefined
  const coins = typed ? Number(typed) : worked === undefined ? 0 : Number(worked) / 10 ** decimals
  const under = inDollars
    ? `${coins.toLocaleString('en-US', { maximumFractionDigits: fraction })} ${asset.symbol}`
    : undefined
  return (
    <div className="rounded-[1.6rem] bg-muted p-4 transition-shadow focus-within:shadow-[inset_0_0_0_1.5px_var(--ring)]">
      <div className="flex h-7 items-center justify-between gap-3">
        <label htmlFor={id} className="label-mono shrink-0">
          {label}
        </label>
        {corner}
      </div>
      <div className="mt-1 flex items-center gap-3">
        <AmountField
          id={id}
          label={label}
          typed={typed}
          worked={worked}
          decimals={decimals}
          fraction={fraction}
          price={inDollars ? price : undefined}
          onAmount={onAmount}
          loading={loading}
          updating={updating}
        />
        <TokenButton asset={asset} onPick={onPick} />
      </div>
      <div className="mt-1 flex h-6 items-center justify-between gap-2 text-muted-foreground text-sm">
        {price !== undefined ? (
          <button
            type="button"
            onClick={() => setDollarsFor(inDollars ? null : asset.symbol)}
            aria-label={inDollars ? `Type the amount in ${asset.symbol}` : 'Type the amount in dollars'}
            className="thumb-area flex shrink-0 items-center gap-1 rounded-full font-mono transition-colors hover:text-foreground"
          >
            {under ?? <Worth usd={filled ? usd : 0} />}
            <Icon icon={ArrowDataTransferVerticalIcon} size={13} />
          </button>
        ) : filled ? (
          <Worth usd={usd} />
        ) : (
          <span />
        )}
        {note}
      </div>
    </div>
  )
}

function Worth({ usd }: { usd: number | undefined }) {
  return usd === undefined ? (
    <span className="font-mono">—</span>
  ) : usd === 0 ? (
    <span className="font-mono">{formatUsd(0)}</span>
  ) : (
    <NumberFlow
      locales="en-US"
      value={usd}
      format={{ style: 'currency', currency: 'USD', maximumFractionDigits: 2 }}
      className="font-mono text-sm"
    />
  )
}
