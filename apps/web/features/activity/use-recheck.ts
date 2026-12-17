'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState } from 'react'
import { finishArrival } from '@/lib/engine/arrival'
import { tradesOnArrival } from '@/lib/engine/arrival-terms'
import { checkBridge, nextStep } from '@/lib/engine/runner'
import type { SwapRecord } from '@/lib/engine/swap'
import { persistSwap } from './store'

const RECHECK_MS = 20_000

/**
 * Keeps a list of swaps current without opening each one: those a bridge is still working on, and swap contracts
 * holding BCH to trade (no approval needed for either). Returns when it last looked, for "3 min ago".
 */
export function useRecheck(records: SwapRecord[] | undefined): number {
  const queryClient = useQueryClient()
  const [now, setNow] = useState(() => Date.now())
  const checking = useRef(false)
  const waiting = useMemo(
    () =>
      records?.filter((r) => nextStep(r) === 'wait' || (nextStep(r) === 'finish' && tradesOnArrival(r))) ??
      [],
    [records],
  )
  useEffect(() => {
    if (!waiting.length) return
    const tick = async () => {
      if (checking.current) return
      checking.current = true
      try {
        for (const record of waiting) {
          const step = nextStep(record) === 'wait' ? checkBridge : finishArrival
          const next = await step(record, () => {}).catch(() => record)
          if (next !== record) await persistSwap(queryClient, next)
        }
      } finally {
        checking.current = false
        setNow(Date.now())
      }
    }
    void tick()
    const timer = setInterval(() => void tick(), RECHECK_MS)
    return () => clearInterval(timer)
  }, [waiting, queryClient])
  return now
}

export function ago(at: number, now: number) {
  const minutes = Math.round((now - at) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}
