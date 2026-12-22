'use client'

import { Alert02Icon, ArrowUpRight01Icon, Tick02Icon } from '@hugeicons/core-free-icons'
import { motion, useReducedMotion } from 'motion/react'
import type { ReactNode } from 'react'
import type { ChainId } from '@/lib/constants/chains'
import { cn } from '@/lib/utils'
import { Icon } from './icon'
import { ChainLogo } from './logos'

/**
 * The swap tracker's spine: one row per step across both chains, each with its chain, its state, when it happened
 * and a link to the transaction. Hand-built glue: no registry has a two-chain stepper on Base UI (coss's stepper
 * is Radix). Styled from the tokens: green done, vermilion active (pulsing), muted pending, red failed.
 */

export type StepState = 'done' | 'active' | 'pending' | 'failed'

export interface TimelineStep {
  id: string
  title: string
  detail?: ReactNode
  chain?: ChainId
  state: StepState
  /** A short time label, e.g. "19:42:08" or "~3 min". */
  at?: string
  href?: string
}

const NODE: Record<StepState, string> = {
  done: 'candy-green text-white shadow-gloss',
  active: 'candy-vermilion text-white shadow-gloss',
  pending: 'bg-muted text-muted-foreground ring-1 ring-border',
  failed: 'candy-red text-white shadow-gloss',
}

export function StepTimeline({
  steps,
  compact = false,
  className,
}: {
  steps: TimelineStep[]
  /** In a window: smaller marks, and only the step under way explains itself. */
  compact?: boolean
  className?: string
}) {
  const still = useReducedMotion()
  return (
    <ol className={cn('relative', className)}>
      {steps.map((step, i) => {
        const last = i === steps.length - 1
        return (
          <li
            key={step.id}
            className={cn('relative flex last:pb-0', compact ? 'gap-3 pb-3.5' : 'gap-4 pb-6')}
          >
            {!last ? (
              <span
                aria-hidden
                className={cn(
                  'absolute w-0.5 overflow-hidden rounded-full bg-border',
                  compact ? 'top-7.5 bottom-0.5 left-[11px]' : 'top-9 bottom-1 left-[17px]',
                )}
              >
                <motion.span
                  className="block w-full bg-(--success)"
                  initial={false}
                  animate={{ height: step.state === 'done' ? '100%' : '0%' }}
                  transition={{ duration: still ? 0 : 0.6, ease: [0.22, 1, 0.36, 1] }}
                />
              </span>
            ) : null}
            <span className="relative z-10 shrink-0 self-start">
              <span
                className={cn(
                  'flex items-center justify-center text-sm transition-colors duration-300',
                  compact ? 'size-6 rounded-lg' : 'size-9 rounded-[11px]',
                  NODE[step.state],
                )}
              >
                {step.state === 'done' ? (
                  <motion.span
                    key="done"
                    className="flex"
                    initial={still ? false : { scale: 0.4 }}
                    animate={{ scale: 1 }}
                    transition={{ type: 'spring', stiffness: 520, damping: 16 }}
                  >
                    <Icon icon={Tick02Icon} strokeWidth={2.4} size={compact ? 14 : 18} />
                  </motion.span>
                ) : step.state === 'failed' ? (
                  <Icon icon={Alert02Icon} strokeWidth={2} size={compact ? 14 : 18} />
                ) : (
                  <span className="font-mono text-xs">{i + 1}</span>
                )}
              </span>
              {step.state === 'active' && !still ? (
                <span
                  aria-hidden
                  className={cn(
                    'absolute inset-0 animate-ping bg-(--vermilion) opacity-30',
                    compact ? 'rounded-lg' : 'rounded-[11px]',
                  )}
                />
              ) : null}
              {step.chain && !compact ? (
                <ChainLogo
                  chain={step.chain}
                  size={16}
                  className="absolute -right-1.5 -bottom-1.5 rounded-full ring-2 ring-card"
                />
              ) : null}
            </span>
            <div className={cn('min-w-0 flex-1', compact ? 'pt-0.5 text-sm' : 'pt-1')}>
              <div className="flex items-baseline gap-3">
                <p className={cn('font-medium', step.state === 'pending' && 'text-muted-foreground')}>
                  {step.title}
                </p>
                {step.at ? (
                  <span className="ml-auto shrink-0 font-mono text-muted-foreground text-xs">{step.at}</span>
                ) : null}
                {step.href && compact && step.state !== 'pending' ? (
                  <a
                    href={step.href}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`View the transaction: ${step.title}`}
                    className={cn(
                      '-m-2.5 shrink-0 self-center p-2.5 text-muted-foreground transition-colors hover:text-primary',
                      !step.at && 'ml-auto',
                    )}
                  >
                    <Icon icon={ArrowUpRight01Icon} size={16} />
                  </a>
                ) : null}
              </div>
              {step.detail && (!compact || step.state === 'active' || step.state === 'failed') ? (
                <div className={cn('mt-0.5 text-muted-foreground', compact ? 'text-xs' : 'text-sm')}>
                  {step.detail}
                </div>
              ) : null}
              {step.href && !compact ? (
                <a
                  href={step.href}
                  target="_blank"
                  rel="noreferrer"
                  className="thumb-area mt-1 inline-flex items-center gap-1 font-medium text-primary text-sm hover:underline"
                >
                  View transaction
                  <Icon icon={ArrowUpRight01Icon} />
                </a>
              ) : null}
            </div>
          </li>
        )
      })}
    </ol>
  )
}
