'use client'

import { type QueryKey, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { AMOUNT_DEBOUNCE_MS, QUOTE_REFETCH_MS, QUOTE_STALE_MS } from '@/lib/constants/limits'
import type { UsdPrices } from '@/lib/engine/costs'
import { quoteLocal } from '@/lib/engine/local-quote'
import { quoteRoute } from '@/lib/engine/quote'
import { firstGuess, quoteForReceive } from '@/lib/engine/receive'
import {
  type BridgePair,
  isLocal,
  type LocalPair,
  type Pair,
  type ProviderId,
  type QuoteRequest,
  type RouteOutcome,
  type RouteVia,
} from '@/lib/engine/types'

export const ROUTE_PROVIDERS: RouteVia[] = ['near', 'thorchain', 'cauldron']

/** The value, held back until it stops changing for `delay` ms. */
export function useDebounced<T>(value: T, delay = AMOUNT_DEBOUNCE_MS): T {
  const [held, setHeld] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setHeld(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])
  return held
}

/** Direction, then the two assets: [chain, coin, Bitcoin Cash asset], or [paid, received] on Bitcoin Cash. */
function pairKey(pair: Pair) {
  return isLocal(pair)
    ? ([pair.direction, 'bch', pair.from, pair.to] as const)
    : ([pair.direction, pair.coin.chain, pair.coin.symbol, pair.bchAsset] as const)
}

export function routeKey(provider: RouteVia, req: QuoteRequest) {
  return [
    'route',
    provider,
    ...pairKey(req.pair),
    req.exact ?? 'pay',
    req.amount.toString(),
    req.slippageBps,
    req.addresses?.stableSide ?? '',
    req.addresses?.bchPlain ?? '',
  ] as const
}

/** Key positions 2–6: the pair, and which side was typed. */
function samePair(a: QueryKey, b: QueryKey) {
  return [2, 3, 4, 5, 6].every((i) => a[i] === b[i])
}

/** The bridges carry bridged pairs; Cauldron alone carries pairs that stay on Bitcoin Cash. */
function carries(provider: RouteVia, pair: Pair) {
  return (provider === 'cauldron') === isLocal(pair)
}

async function quote(provider: RouteVia, req: QuoteRequest, signal: AbortSignal): Promise<RouteOutcome> {
  const outcome = await (provider === 'cauldron'
    ? quoteLocal(req as QuoteRequest<LocalPair>)
    : quoteRoute(provider as ProviderId, req as QuoteRequest<BridgePair>, signal))
  if (outcome.ok && outcome.route.amountOut > 0n)
    lastRate.set(rateKey(provider, req.pair), { paid: outcome.route.amountIn, got: outcome.route.amountOut })
  return outcome
}

/** Each route's latest rate per pair: where working back from a receive amount starts, so most take one or two quotes. */
const lastRate = new Map<string, { paid: bigint; got: bigint }>()

function rateKey(provider: RouteVia, pair: Pair) {
  return [provider, ...pairKey(pair)].join()
}

/** The pay amount to try first for `wanted`: from this route's own last rate, else from live prices. */
function guessFor(provider: RouteVia, pair: Pair, wanted: bigint, prices: UsdPrices | undefined) {
  const rate = lastRate.get(rateKey(provider, pair))
  return rate ? (wanted * rate.paid + rate.got - 1n) / rate.got : firstGuess(pair, wanted, prices)
}

/**
 * One query per provider (a separate `useQuery` each: `keepPreviousData` is unreliable inside `useQueries`), so
 * each route appears as soon as its provider answers. Quotes are fresh for 10 s and refresh every 15 s; a changed
 * request aborts the old one. While a new amount is priced the previous result stays on screen, but only for the
 * same pair: an old USDC → PUSD amount never shows under a USDC → MUSD heading.
 */
export function useRouteQuote(provider: RouteVia, request: QuoteRequest | null, prices?: UsdPrices) {
  // A provider that does not carry this pair stays idle (no quote, no stale result).
  const carried = request && carries(provider, request.pair) ? request : null
  // Working back from a receive amount starts at a guess; until prices allow one, it waits.
  const backwards = carried?.exact === 'receive'
  const ready = !backwards || guessFor(provider, carried.pair, carried.amount, prices) !== undefined
  const req = ready ? carried : null
  const queryKey = req ? routeKey(provider, req) : ['route', provider, 'idle']
  return useQuery({
    queryKey,
    queryFn: ({ signal }): Promise<RouteOutcome> => {
      const request = req as QuoteRequest
      const guess = backwards ? guessFor(provider, request.pair, request.amount, prices) : undefined
      return guess === undefined
        ? quote(provider, request, signal)
        : quoteForReceive(request, guess, (r) => quote(provider, r, signal))
    },
    enabled: Boolean(req && req.amount > 0n),
    staleTime: QUOTE_STALE_MS,
    refetchInterval: QUOTE_REFETCH_MS,
    placeholderData: (previous, previousQuery) =>
      previousQuery && samePair(previousQuery.queryKey, queryKey) ? previous : undefined,
    retry: 1,
  })
}
