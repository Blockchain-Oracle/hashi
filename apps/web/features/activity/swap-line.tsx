'use client'

import { ArrowRight02Icon, RepeatIcon } from '@hugeicons/core-free-icons'
import type { Route } from 'next'
import Link from 'next/link'
import { Icon } from '@/components/kit/icon'
import { AssetOnChain } from '@/components/kit/logos'
import { displayDecimals, formatShort } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { Entry, EntrySide } from './entry'

/** An amount that shares its line with another: whole numbers once it passes a thousand. */
function brief(side: EntrySide): string {
  if (side.base === undefined) return side.symbol
  const large = side.base >= 1000n * 10n ** BigInt(side.decimals)
  const places = large ? 0 : Math.min(displayDecimals(side.symbol), 4)
  return `${formatShort(side.base, side.decimals, places)} ${side.symbol}`
}

/** One swap in the wallet panel: what for what, where it stands, and once it is over, the same again. */
export function SwapLine({
  entry,
  onOpen,
  onAgain,
}: {
  entry: Entry
  onOpen: () => void
  onAgain: (query: string) => void
}) {
  const { pay, receive, stands, again } = entry
  return (
    <li className="flex items-center rounded-2xl transition-colors hover:bg-muted">
      <Link
        href={entry.href as Route}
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
              {brief(pay)}
              <Icon icon={ArrowRight02Icon} size={14} className="shrink-0 text-muted-foreground" />
            </span>
            <span>{brief(receive)}</span>
          </span>
          <span className={cn('block truncate text-xs', stands.tone)}>{stands.text}</span>
        </span>
      </Link>
      {again ? (
        <button
          type="button"
          onClick={() => onAgain(again)}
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
