'use client'

import { useSyncExternalStore } from 'react'
import type { StepOptions } from '@/lib/engine/runner'

/** `check`: no wallet is asked, a payment whose answer was lost is being looked for. */
export type AskKind = 'deposit' | 'finish' | 'check'
export type Accept = NonNullable<StepOptions['accept']>

/**
 * What a swap is asking a wallet for right now, shared by everything that shows that swap. A request stays open in the
 * wallet when its window closes or the person moves to another page, so it lives here and not in a component: the swap
 * reopened elsewhere says it is still waiting, and never asks for the same deposit twice.
 */
export interface Ask {
  busy: AskKind | null
  /** When the wallet was asked. */
  since: number
  error: string | null
  /** After prices moved past the floor: the step to retry and the lower floor it would accept. */
  offer: { kind: AskKind; accept: Accept } | null
}

const IDLE: Ask = { busy: null, since: 0, error: null, offer: null }
const asks = new Map<string, Ask>()
const listeners = new Set<() => void>()

export function askOf(id: string): Ask {
  return asks.get(id) ?? IDLE
}

export function setAsk(id: string, next: Partial<Ask>) {
  asks.set(id, { ...askOf(id), ...next })
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Runs one step of a swap while no other tab is running one: each tab has its own page, and two of them could each have
 * the wallet asked for the same deposit.
 */
export async function alone<T>(id: string, step: () => Promise<T>): Promise<T> {
  // Browsers from before 2022 have no locks: there the saved swap, read right before each step, is what is left.
  if (!navigator.locks) return step()
  return navigator.locks.request(`hashi-swap:${id}`, { ifAvailable: true }, (lock) => {
    if (!lock) throw new Error('Your wallet was already asked in another tab. Finish there, or close it.')
    return step()
  })
}

export function useAsk(id: string): Ask {
  return useSyncExternalStore(
    subscribe,
    () => askOf(id),
    () => IDLE,
  )
}
