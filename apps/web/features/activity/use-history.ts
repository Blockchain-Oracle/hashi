'use client'

import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useBchWallet } from '@/features/wallets/bch-wallet'
import { useEvmWallet } from '@/features/wallets/evm-wallet'
import type { PublicCrossing } from '@/lib/explorer/crossings.server'
import { type Entry, entryOfCrossing, entryOfRecord } from './entry'
import { useSwapRecords } from './store'

/** The server refreshes its own copy of the bridge's records once a minute. */
const REFRESH_MS = 60_000

async function swapsElsewhere(addresses: string[]): Promise<PublicCrossing[]> {
  const response = await fetch('/api/history', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ addresses }),
  })
  if (!response.ok) throw new Error(`History answered ${response.status}`)
  return ((await response.json()) as { swaps: PublicCrossing[] }).swaps
}

/**
 * Every swap of the person here, newest first: those started in this browser, and those the connected wallets made on
 * another device. One swap is never listed twice: a record here holds the deposit address the bridge knows it by.
 */
export function useHistory(now: number): { entries: Entry[]; loading: boolean } {
  const records = useSwapRecords()
  const { evmAddress, solanaAddress } = useEvmWallet()
  const { scan, receive } = useBchWallet()
  const addresses = useMemo(() => {
    const bch = [receive, ...(scan.data?.addresses ?? [])].flatMap((a) => (a ? [a.plain] : []))
    return [...new Set([evmAddress, solanaAddress, ...bch].filter((a) => a !== undefined))].sort()
  }, [evmAddress, solanaAddress, scan.data, receive])
  const elsewhere = useQuery({
    queryKey: ['history', addresses],
    enabled: addresses.length > 0,
    queryFn: () => swapsElsewhere(addresses),
    placeholderData: (kept) => (addresses.length ? kept : undefined),
    refetchInterval: REFRESH_MS,
  })
  const entries = useMemo(() => {
    const here = records.data ?? []
    const known = new Set(here.map((r) => r.depositAddress))
    const away = addresses.length ? (elsewhere.data?.filter((c) => !known.has(c.id)) ?? []) : []
    return [...here.map((r) => entryOfRecord(r, now)), ...away.map((c) => entryOfCrossing(c, now))].sort(
      (a, b) => b.at - a.at,
    )
  }, [records.data, elsewhere.data, addresses, now])
  // Nothing here yet and the wallets' swaps still being looked up: not "no swaps" until both have answered.
  return { entries, loading: records.isLoading || (entries.length === 0 && elsewhere.isLoading) }
}
