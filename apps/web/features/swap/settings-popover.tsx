'use client'

import { Settings02Icon } from '@hugeicons/core-free-icons'
import { useState } from 'react'
import { Icon } from '@/components/kit/icon'
import { Panel } from '@/components/kit/panel'
import { Button } from '@/components/ui/button'
import { PopoverTrigger } from '@/components/ui/popover'
import { BCH_OUT_SLIPPAGE_BPS, DEFAULT_SLIPPAGE_BPS } from '@/lib/constants/limits'
import { cn } from '@/lib/utils'
import { MAX_SLIPPAGE_BPS } from './slippage-store'
import type { Swap } from './use-swap'

/** Null is Auto: Hashi's own, by direction. */
const PRESETS: readonly (number | null)[] = [null, 50, 100, 300]

/** Swap settings: how far the price may move before the swap refunds instead of filling. */
export function SettingsPopover({ swap }: { swap: Swap }) {
  const { state, dispatch, slippageBps } = swap
  const own = state.slippageBps
  const custom = !PRESETS.includes(own)
  const [customText, setCustomText] = useState('')
  const cashOut = state.direction === 'out'

  return (
    <Panel
      title="Swap settings"
      align="end"
      className="w-[min(22rem,calc(100vw-2rem))]"
      trigger={
        <PopoverTrigger
          render={<Button variant="ghost" size="icon-sm" aria-label="Swap settings" />}
          className={cn('thumb-area', own !== null && 'text-primary')}
        >
          <Icon icon={Settings02Icon} />
        </PopoverTrigger>
      }
    >
      <div className="flex flex-col gap-5 p-1">
        <div className="flex flex-col gap-2.5">
          <div className="flex items-baseline justify-between">
            <span className="font-medium">Max slippage</span>
            <span className="font-mono text-muted-foreground text-sm">{(slippageBps / 100).toFixed(2)}%</span>
          </div>
          <div className="grid grid-cols-5 gap-1 rounded-2xl bg-muted p-1">
            {PRESETS.map((bps) => (
              <button
                key={bps ?? 'auto'}
                type="button"
                onClick={() => {
                  setCustomText('')
                  dispatch({ type: 'slippage', bps })
                }}
                className={cn(
                  'h-9 rounded-xl font-mono text-sm transition-colors',
                  own === bps ? 'bg-card shadow-card' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {bps === null ? 'Auto' : `${bps / 100}%`}
              </button>
            ))}
            <label
              className={cn(
                'flex h-9 items-center rounded-xl px-2 font-mono text-sm pointer-coarse:text-base',
                custom ? 'bg-card shadow-card' : 'text-muted-foreground',
              )}
            >
              <input
                inputMode="decimal"
                placeholder={custom ? `${slippageBps / 100}` : 'Other'}
                aria-label="Custom slippage in percent"
                value={customText}
                onChange={(e) => {
                  const text = e.target.value.replace(/[^0-9.]/g, '')
                  setCustomText(text)
                  const bps = Math.round(Number(text) * 100)
                  if (bps > 0 && bps <= MAX_SLIPPAGE_BPS) dispatch({ type: 'slippage', bps })
                }}
                className="w-full min-w-0 bg-transparent text-center outline-none placeholder:font-sans placeholder:text-xs"
              />
            </label>
          </div>
          <p className="text-muted-foreground text-xs leading-relaxed">
            If the price moves more than this before your swap fills, it comes back to you instead.
            {own === null ? (
              <span className="mt-1 block">
                Auto is {BCH_OUT_SLIPPAGE_BPS / 100}% when you leave Bitcoin Cash, where the bridge waits for
                blocks, and {DEFAULT_SLIPPAGE_BPS / 100}% for everything else.
              </span>
            ) : slippageBps > BCH_OUT_SLIPPAGE_BPS ? (
              <span className="mt-1 block text-(--warning)">
                High slippage: you may receive noticeably less.
              </span>
            ) : cashOut && slippageBps < BCH_OUT_SLIPPAGE_BPS ? (
              <span className="mt-1 block text-(--warning)">
                Leaving Bitcoin Cash takes 20 minutes or more, so under {BCH_OUT_SLIPPAGE_BPS / 100}% more
                swaps come back.
              </span>
            ) : null}
          </p>
        </div>
      </div>
    </Panel>
  )
}
