'use client'

import { Tick02Icon } from '@hugeicons/core-free-icons'
import { motion, useReducedMotion } from 'motion/react'
import type { ReactNode } from 'react'
import { Icon } from '@/components/kit/icon'
import { AssetLogo, AssetOnChain } from '@/components/kit/logos'
import { CHAINS } from '@/lib/constants/chains'
import type { SideAsset } from '@/lib/engine/pair'
import { cn } from '@/lib/utils'

/** The arch, in its own 100 × 40 box: a quadratic with its control point in the middle, so x is the share crossed. */
const FOOT = 37
const CROWN = -20
const ARCH = `M0 ${FOOT}Q50 ${CROWN} 100 ${FOOT}`
const heightAt = (t: number) => FOOT + 2 * t * (1 - t) * (CROWN - FOOT)
const POSTS = [0.2, 0.35, 0.5, 0.65, 0.8]

export type CrossingState = 'ready' | 'asking' | 'moving' | 'done' | 'stopped'

export interface CrossingSide {
  symbol: SideAsset['symbol']
  chain: SideAsset['chain']
  amount: string
}

/**
 * The swap as the bridge it is named after: your coin waits at one end while the wallet is asked, crosses the arch as
 * the time runs (`crossed`, 0 to 1), and the other coin lands green at the far end. `children` sits under the arch: the
 * wallet being asked, or the clock.
 */
export function Crossing({
  pay,
  receive,
  state,
  crossed = 0,
  children,
}: {
  pay: CrossingSide
  receive: CrossingSide
  state: CrossingState
  crossed?: number
  children?: ReactNode
}) {
  const still = useReducedMotion()
  const t = state === 'done' ? 1 : state === 'moving' ? Math.min(0.94, Math.max(0.06, crossed)) : 0
  return (
    <div className="grid grid-cols-[3rem_minmax(0,1fr)_3rem] gap-x-1">
      <Post side={pay} waiting={state === 'asking' && !still} />
      <div className="relative h-24">
        <div className="absolute inset-x-1 top-0 h-[2.6rem]">
          <svg
            viewBox="0 0 100 40"
            preserveAspectRatio="none"
            aria-hidden
            className="absolute inset-0 size-full overflow-visible"
          >
            <g className="stroke-foreground/12" fill="none" strokeLinecap="round">
              {POSTS.map((x) => (
                <path
                  key={x}
                  d={`M${x * 100} ${heightAt(x)}V${FOOT}`}
                  strokeWidth="1.5"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              <path d={ARCH} strokeWidth="4" vectorEffect="non-scaling-stroke" />
            </g>
          </svg>
          {/* The part already crossed, uncovered from the left as the coin goes. */}
          <svg
            viewBox="0 0 100 40"
            preserveAspectRatio="none"
            aria-hidden
            className={cn(
              'absolute inset-0 size-full overflow-visible transition-[clip-path] duration-1000 ease-linear motion-reduce:transition-none',
              t === 0 && 'opacity-0',
            )}
            style={{ clipPath: `inset(-0.5rem ${t < 1 ? `${(1 - t) * 100}%` : '-0.5rem'} -0.5rem -0.5rem)` }}
          >
            <path
              d={ARCH}
              fill="none"
              strokeWidth="4"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              className={cn(
                'transition-[stroke] duration-500',
                state === 'done' ? 'stroke-(--success)' : 'stroke-primary',
              )}
            />
          </svg>
          {state === 'moving' ? (
            <span
              aria-hidden
              className="absolute -mt-3 -ml-3 flex size-6 rounded-full bg-card shadow-card ring-2 ring-card transition-[left,top] duration-1000 ease-linear motion-reduce:transition-none"
              style={{ left: `${t * 100}%`, top: `${(heightAt(t) / 40) * 100}%` }}
            >
              <AssetLogo asset={pay.symbol} size={24} />
            </span>
          ) : null}
        </div>
        <div className="absolute inset-x-0 bottom-0 flex h-[3.1rem] items-center justify-center">
          {children}
        </div>
      </div>
      <Post side={receive} end landed={state === 'done'} />
    </div>
  )
}

/** One end of the bridge: the coin on its network, and how much. */
function Post({
  side,
  end = false,
  waiting = false,
  landed = false,
}: {
  side: CrossingSide
  end?: boolean
  waiting?: boolean
  landed?: boolean
}) {
  return (
    <div
      className={cn(
        // Both ends lie on one line: the coins at the arch's feet, the amounts under them.
        'grid grid-cols-[100%] grid-rows-[4.25rem_auto] content-start',
        end ? 'justify-items-end text-right' : 'justify-items-start',
      )}
    >
      <motion.span
        className="relative flex self-center"
        animate={landed ? { scale: [1, 1.18, 1] } : { scale: 1 }}
        transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
      >
        {waiting ? (
          <span aria-hidden className="absolute inset-0 animate-ping rounded-full bg-primary/25" />
        ) : null}
        <AssetOnChain asset={side.symbol} chain={side.chain} size={48} className="relative" />
        {landed ? (
          <motion.span
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ type: 'spring', stiffness: 500, damping: 18, delay: 0.15 }}
            className="candy-green absolute -top-1 -left-1 grid size-5 place-items-center rounded-full text-white ring-2 ring-card"
          >
            <Icon icon={Tick02Icon} size={12} strokeWidth={3} />
          </motion.span>
        ) : null}
      </motion.span>
      {/* Wider than its column on purpose: it runs under the arch's foot, never into the middle. */}
      <span className="max-w-25 whitespace-nowrap">
        <span className="block font-medium font-mono leading-tight tracking-[-0.03em]">{side.amount}</span>
        <span className="block truncate text-muted-foreground text-xs">
          {side.chain === 'bch' ? side.symbol : `${side.symbol} · ${CHAINS[side.chain].name}`}
        </span>
      </span>
    </div>
  )
}
