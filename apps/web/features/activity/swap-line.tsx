'use client'

import { ArrowRight02Icon, RepeatIcon } from '@hugeicons/core-free-icons'
import Link from 'next/link'
import { Icon } from '@/components/kit/icon'
import { AssetOnChain } from '@/components/kit/logos'
import { isTerminal, type SwapRecord } from '@/lib/engine/swap'
import { displayDecimals, formatShort } from '@/lib/format'
import { cn } from '@/lib/utils'
import { clock } from './progress'
import { paySide, receiveSide, secondsLeft } from './steps'
import { statusPill } from './tracker'
import { ago } from './use-recheck'

/** Where a swap stands, in a few words: the time left while it travels, what it needs, or how it ended. */
export function standing(record: SwapRecord, now: number): { text: string; tone: string } {
  const left = secondsLeft(record, now)
  if (left !== undefined)
    return { text: left > 0 ? `${clock(left * 1000)} left` : 'On its way', tone: 'text-primary' }
  if (record.status === 'quoted')
    return {
      text: record.selfSend ? 'Waiting for your coins' : 'Waiting for your approval',
      tone: 'text-(--warning)',
    }
  const { label } = statusPill(record)
  if (!isTerminal(record)) return { text: label, tone: 'text-(--warning)' }
  return {
    text: `${label} · ${ago(record.updatedAt, now)}`,
    tone: record.status === 'completed' ? 'text-(--success)' : 'text-muted-foreground',
  }
}

/** An amount that shares its line with another: whole numbers once it passes a thousand. */
function brief(base: bigint, side: ReturnType<typeof paySide>): string {
  const large = base >= 1000n * 10n ** BigInt(side.decimals)
  return formatShort(base, side.decimals, large ? 0 : Math.min(displayDecimals(side.symbol), 4))
}

/** One swap in the wallet panel: what for what, where it stands, and once it is over, the same again. */
export function SwapLine({
  record,
  now,
  onOpen,
  onAgain,
}: {
  record: SwapRecord
  now: number
  onOpen: () => void
  onAgain: (record: SwapRecord) => void
}) {
  const pay = paySide(record)
  const receive = receiveSide(record)
  const out = record.receivedAmount ?? record.quoted?.amountOut
  const { text, tone } = standing(record, now)
  return (
    <li className="flex items-center rounded-2xl transition-colors hover:bg-muted">
      <Link
        href={`/activity/${record.id}`}
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl py-2.5 pl-3"
      >
        <span className="relative flex shrink-0">
          <AssetOnChain asset={pay.symbol} chain={pay.chain} size={26} />
          <AssetOnChain asset={receive.symbol} chain={receive.chain} size={26} className="-ml-1.5" />
        </span>
        <span className="min-w-0">
          {/* Two long amounts take two lines on a small phone: neither is ever cut. */}
          <span className="flex flex-wrap items-center gap-x-1 font-medium text-sm [&>span]:whitespace-nowrap">
            <span className="flex items-center gap-1">
              {brief(BigInt(record.amountIn), pay)} {pay.symbol}
              <Icon icon={ArrowRight02Icon} size={14} className="shrink-0 text-muted-foreground" />
            </span>
            <span>
              {out ? `${brief(BigInt(out), receive)} ` : ''}
              {receive.symbol}
            </span>
          </span>
          <span className={cn('block truncate text-xs', tone)}>{text}</span>
        </span>
      </Link>
      {isTerminal(record) ? (
        <button
          type="button"
          onClick={() => onAgain(record)}
          aria-label="Swap the same again"
          className="thumb-area mx-2 flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-full bg-muted px-3 font-medium text-xs transition-colors hover:bg-accent max-sm:size-9 max-sm:p-0"
        >
          <Icon icon={RepeatIcon} size={16} />
          <span className="max-sm:hidden">Again</span>
        </button>
      ) : null}
    </li>
  )
}
