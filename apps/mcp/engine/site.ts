// What the MCP server shares with hashi.cash. Hashi's runner calls its own server with relative paths
// (`/api/arrivals` to keep a swap contract's terms for the refund keeper, `/api/relay` for gasless USDC); on this
// server those go to hashi.cash itself, so a swap started in a chat has the same safety net as one started there.

import { arrivalsReady as keeperReady } from '../../web/lib/engine/arrival-terms'
import type { UsdPrices } from '../../web/lib/engine/costs'
import { getNearTokens } from '../../web/lib/providers/near'

const SITE = (process.env.SITE_URL ?? 'https://hashi.cash').replace(/\/$/, '')

export const siteUrl = (path: string) => `${SITE}${path}`

/** No request from the engine (a bridge, Cauldron, hashi.cash) waits longer than this unless it set its own limit. */
const REQUEST_TIMEOUT_MS = 20_000

// Relative URLs (only Hashi's own `/api/…`) resolve against hashi.cash; everything else is untouched. Every request
// gets a time limit, so a bridge that never answers can't hold a swap's step (and its lock) for ever.
const nativeFetch = globalThis.fetch.bind(globalThis)
globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
  nativeFetch(typeof input === 'string' && input.startsWith('/') ? siteUrl(input) : input, {
    ...init,
    signal: init?.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })) as typeof fetch

/** A value read at most once a minute (prices, keeper and relayer readiness). */
function cached<T>(read: () => Promise<T>, ms = 60_000) {
  let entry: { at: number; value: Promise<T> } | undefined
  return () => {
    if (!entry || Date.now() - entry.at > ms) {
      const value = read()
      entry = { at: Date.now(), value }
      value.catch(() => {
        entry = undefined
      })
    }
    return entry.value
  }
}

/** Live coin prices by symbol, from NEAR Intents' token list (as hashi.cash's market hook reads them). */
export const usdPrices = cached(async (): Promise<UsdPrices> => {
  const prices: Record<string, number> = {}
  for (const t of await getNearTokens()) prices[t.symbol] ??= t.price
  return prices
})

/** Whether hashi.cash's swap-contract keeper is running (needed for one-approval PUSD and MUSD). */
export const contractsReady = cached(() => keeperReady())

/**
 * Gas on us on Bitcoin Cash: whether hashi.cash's fee wallet can pay the network fee of what the paired Bitcoin Cash
 * wallet signs (the runner asks it for a coin and a signature on each transaction; see web/lib/bch/sponsor).
 */
export const sponsorFunded = cached(async () => {
  try {
    const response = await fetch(siteUrl('/api/sponsor'), { cache: 'no-store' })
    if (!response.ok) return false
    return ((await response.json()) as { funded?: unknown }).funded === true
  } catch {
    return false
  }
})

/** Whether hashi.cash's gas relayer holds enough Base ETH to pay for a gasless deposit. */
export const relayerFunded = cached(async () => {
  try {
    const response = await fetch(siteUrl('/api/relay'), { cache: 'no-store' })
    if (!response.ok) return false
    return ((await response.json()) as { funded?: unknown }).funded === true
  } catch {
    return false
  }
})
