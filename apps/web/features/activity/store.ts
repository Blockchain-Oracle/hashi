'use client'

import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { ENDED_LOOK_BACK_MS } from '@/lib/constants/limits'
import { watchedAfterEnd } from '@/lib/engine/expiry'
import { expireIfStale, followDeposit, quoteDeadline, settlePending } from '@/lib/engine/runner'
import { isTerminal, loadSwap, loadSwaps, type SwapRecord, saveSwap } from '@/lib/engine/swap'
import { askOf } from './asks'

/** Every saved swap, newest first (IndexedDB, this browser only). */
export function useSwapRecords() {
  return useQuery({ queryKey: ['swaps'], queryFn: loadSwaps })
}

export function useSwapRecord(id: string) {
  return useQuery({ queryKey: ['swaps', id], queryFn: async () => (await loadSwap(id)) ?? null })
}

/** Save a new version of a swap and show it everywhere at once. */
export async function persistSwap(queryClient: QueryClient, record: SwapRecord): Promise<void> {
  await saveSwap(record)
  queryClient.setQueryData(['swaps', record.id], record)
  await queryClient.invalidateQueries({ queryKey: ['swaps'], exact: true })
}

/**
 * Saves what a background check found, unless the swap moved on while it ran (cancelled, say): a check that started
 * before must not put it back.
 */
export async function persistChecked(queryClient: QueryClient, checked: SwapRecord, next: SwapRecord) {
  if (next === checked) return
  const saved = await loadSwap(checked.id)
  if (saved?.updatedAt === checked.updatedAt) await persistSwap(queryClient, next)
}

/**
 * Swaps started on this page load go straight into their next wallet request (the person just pressed "Start
 * swap"); a swap reopened later waits for a click instead.
 */
const autostart = new Set<string>()

export function markAutostart(id: string) {
  autostart.add(id)
}

export function takeAutostart(id: string): boolean {
  return autostart.delete(id)
}

export function inProgress(records: SwapRecord[] | undefined): SwapRecord[] {
  return records?.filter((r) => !isTerminal(r)) ?? []
}

const SWEEP_MS = 60_000

/** Ended swaps from earlier visits, asked about once on this page load. */
const lookedBack = new Set<string>()

/** Whether to ask NEAR about a cancelled or expired swap now: every minute while it can be paid, then once per visit. */
function askAgain(record: SwapRecord, now: number): boolean {
  if (watchedAfterEnd(record, now)) return true
  if (lookedBack.has(record.id) || !watchedAfterEnd(record, now, ENDED_LOOK_BACK_MS)) return false
  lookedBack.add(record.id)
  return true
}

/**
 * Ends swaps whose quote ran out before anything was sent, so none stays "in progress" for good, and brings back an
 * ended one if its address was paid after all. Runs wherever the nav is, on load and every minute, so the
 * in-progress count is right on every page.
 */
export function useExpirySweep() {
  const records = useSwapRecords()
  const queryClient = useQueryClient()
  useEffect(() => {
    const sweep = async () => {
      const now = Date.now()
      for (const record of records.data ?? []) {
        // Paid from Tron, TON or Bitcoin with the answer lost: found, or let go, with its page closed too.
        if (record.sending?.outside) {
          if (askOf(record.id).busy) continue
          await settlePending(
            record,
            { checkpoint: (next) => persistChecked(queryClient, record, next) },
            () => {},
          ).catch(() => {})
          continue
        }
        const deadline = quoteDeadline(record)
        const late = deadline !== undefined && now >= deadline
        if (!late && !askAgain(record, now)) continue
        const next = await (late
          ? expireIfStale(record, now, () => {})
          : followDeposit(record, () => {})
        ).catch(() => record)
        await persistChecked(queryClient, record, next)
      }
    }
    void sweep()
    const timer = setInterval(() => void sweep(), SWEEP_MS)
    return () => clearInterval(timer)
  }, [records.data, queryClient])
}
