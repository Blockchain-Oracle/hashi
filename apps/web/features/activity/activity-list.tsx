'use client'

import { ArrowRight01Icon, ArrowRight02Icon } from '@hugeicons/core-free-icons'
import type { Route } from 'next'
import Link from 'next/link'
import { useState } from 'react'
import { HashiMark } from '@/components/kit/hashi-mark'
import { Icon } from '@/components/kit/icon'
import { AssetOnChain } from '@/components/kit/logos'
import { StatusPill } from '@/components/kit/status-pill'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { displayDecimals, formatShort } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { Entry, EntrySide } from './entry'
import { useSwapRecords } from './store'
import { useHistory } from './use-history'
import { ago, useRecheck } from './use-recheck'

type Filter = 'all' | 'active' | 'completed' | 'problem'

const FILTERS: { id: Filter; label: string; test: (e: Entry) => boolean }[] = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'active', label: 'In progress', test: (e) => e.state === 'active' },
  { id: 'completed', label: 'Completed', test: (e) => e.state === 'completed' },
  {
    id: 'problem',
    label: 'Refunded, failed or expired',
    test: (e) => e.state === 'problem',
  },
]

/**
 * Every swap of the person here: started in this browser, or made by the connected wallets on another device. Swaps
 * still with a bridge are re-checked live in the background, so the list is current without opening each one. A row
 * started here reopens its tracker; one from elsewhere opens its record in the explorer.
 */
export function ActivityList() {
  const records = useSwapRecords()
  const [filter, setFilter] = useState<Filter>('all')
  const now = useRecheck(records.data)
  const { entries, loading } = useHistory(now)
  const shown = entries.filter(FILTERS.find((f) => f.id === filter)?.test ?? (() => true))

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 pt-10 sm:pt-14">
      <div className="flex flex-col gap-2">
        <p className="label-mono">/ Activity</p>
        <h1 className="text-title">Your swaps</h1>
        <p className="text-muted-foreground">From this browser and your connected wallets, checked live.</p>
      </div>

      <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none]">
        {FILTERS.map((f) => {
          const count = entries.filter(f.test).length
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              aria-pressed={filter === f.id}
              className={cn(
                'flex h-9 shrink-0 items-center gap-2 rounded-full px-3.5 font-medium text-sm transition-colors',
                filter === f.id ? 'bg-foreground text-background' : 'bg-muted hover:bg-accent',
              )}
            >
              {f.label}
              <span
                className={cn('font-mono text-xs', filter === f.id ? 'opacity-70' : 'text-muted-foreground')}
              >
                {count}
              </span>
            </button>
          )
        })}
      </div>

      {loading ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-20 rounded-3xl" />
          <Skeleton className="h-20 rounded-3xl" />
        </div>
      ) : shown.length === 0 ? (
        <div className="flex flex-col items-center gap-4 rounded-[2rem] border border-border border-dashed px-6 py-16 text-center">
          <HashiMark size="lg" />
          <div className="flex flex-col gap-1">
            <p className="font-medium text-lg">{filter === 'all' ? 'No swaps yet' : 'Nothing here'}</p>
            <p className="max-w-sm text-muted-foreground text-sm">
              {filter === 'all'
                ? 'Start one, or connect a wallet that has swapped here before.'
                : 'No swaps match this filter.'}
            </p>
          </div>
          {filter === 'all' ? (
            <Button render={<Link href="/swap" />} nativeButton={false}>
              Start a swap
            </Button>
          ) : null}
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {shown.map((entry) => (
            <li key={entry.key}>
              <Row entry={entry} now={now} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function text({ base, decimals, symbol }: EntrySide, prefix = '') {
  return base === undefined
    ? symbol
    : `${prefix}${formatShort(base, decimals, displayDecimals(symbol))} ${symbol}`
}

function Row({ entry, now }: { entry: Entry; now: number }) {
  const { pay, receive, stands, pill } = entry
  return (
    <Link
      href={entry.href as Route}
      className="group flex items-center gap-4 rounded-3xl border border-border bg-card p-4 shadow-card transition-colors hover:bg-muted/60"
    >
      <span className="relative flex shrink-0">
        <AssetOnChain asset={pay.symbol} chain={pay.chain} size={34} />
        <AssetOnChain
          asset={receive.symbol}
          chain={receive.chain}
          size={34}
          className="-ml-2 rounded-full ring-2 ring-card"
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-1.5 font-medium">
          {text(pay)}
          <Icon icon={ArrowRight02Icon} className="text-muted-foreground" />
          {text(receive, entry.estimated ? '≈ ' : '')}
        </span>
        <span className="block truncate text-muted-foreground text-sm">
          {/* The badges on the coins already name the networks; a phone has room for how it stands and when. */}
          <span className={cn('sm:hidden', stands.tone)}>{stands.text}</span>
          <span className="max-sm:hidden">
            {entry.carrier} · {ago(entry.at, now)}
          </span>
        </span>
      </span>
      <StatusPill tone={pill.tone} className="h-7 px-3 text-xs max-sm:hidden">
        {pill.label}
      </StatusPill>
      <Icon
        icon={ArrowRight01Icon}
        className="text-muted-foreground transition-transform group-hover:translate-x-0.5"
      />
    </Link>
  )
}
