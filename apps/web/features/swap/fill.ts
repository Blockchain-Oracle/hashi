'use client'

import type { Route } from 'next'
import { useRouter } from 'next/navigation'
import { useCallback } from 'react'
import { coinId, type PickedAsset } from '@/lib/coins'

/**
 * Filling the swap card from elsewhere: a coin tapped in the wallet panel, or "Do it again" on a finished swap. The
 * card on screen takes it at once; on any other page the swap opens with it.
 */
export type Fill =
  /** Pay with this coin, from the wallet that holds it. */
  | { pay: PickedAsset }
  /** A whole swap, as its link's query. */
  | { query: string }

let card: ((fill: Fill) => void) | undefined

/** The card on screen listens here. */
export function onFill(listener: (fill: Fill) => void): () => void {
  card = listener
  return () => {
    if (card === listener) card = undefined
  }
}

function queryOf(fill: Fill): string {
  if ('query' in fill) return fill.query
  const from = fill.pay.kind === 'coin' ? coinId(fill.pay.coin) : fill.pay.id
  return new URLSearchParams({ from, to: fill.pay.kind === 'coin' ? 'PUSD' : 'USDC.base' }).toString()
}

export function useFillCard(): (fill: Fill) => void {
  const router = useRouter()
  return useCallback(
    (fill) => {
      if (!card) return router.push(`/swap?${queryOf(fill)}` as Route)
      card(fill)
      document.getElementById('pay-amount')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    },
    [router],
  )
}
