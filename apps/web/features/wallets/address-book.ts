'use client'

import { useMemo, useSyncExternalStore } from 'react'
import type { ChainKind } from '@/lib/constants/chains'

/** Addresses someone typed before, newest first, with the name they gave one ("Binance"). In this browser only. */
export interface SavedAddress {
  kind: ChainKind
  address: string
  name?: string
  at: number
}

const KEY = 'hashi_addresses'
const MOST = 20
const NONE: SavedAddress[] = []

let cache: SavedAddress[] | undefined
const listeners = new Set<() => void>()

function read(): SavedAddress[] {
  if (cache) return cache
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    cache = Array.isArray(stored)
      ? stored.filter((a): a is SavedAddress => typeof a?.address === 'string' && typeof a?.kind === 'string')
      : []
  } catch {
    cache = []
  }
  return cache
}

function write(next: SavedAddress[]) {
  cache = next.slice(0, MOST)
  try {
    localStorage.setItem(KEY, JSON.stringify(cache))
  } catch {
    // Private mode: the list still lasts this visit.
  }
  for (const tell of listeners) tell()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const same = (a: SavedAddress, kind: ChainKind, address: string) => a.kind === kind && a.address === address

/** Puts an address at the top of the list, keeping the name it already had unless a new one is given. */
export function rememberAddress(kind: ChainKind, address: string, name?: string) {
  const known = read().find((a) => same(a, kind, address))
  const called = name?.trim() || known?.name
  write([
    { kind, address, at: Date.now(), ...(called ? { name: called } : {}) },
    ...read().filter((a) => !same(a, kind, address)),
  ])
}

export function forgetAddress(kind: ChainKind, address: string) {
  write(read().filter((a) => !same(a, kind, address)))
}

/** The saved addresses that fit a network family. */
export function useSavedAddresses(kind: ChainKind): SavedAddress[] {
  const all = useSyncExternalStore(subscribe, read, () => NONE)
  return useMemo(() => all.filter((a) => a.kind === kind), [all, kind])
}
