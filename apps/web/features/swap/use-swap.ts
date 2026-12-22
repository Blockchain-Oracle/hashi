'use client'

import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useReducer } from 'react'
import { formatUnits, parseUnits } from 'viem'
import { useDepositFees, usePrices } from '@/features/market/use-market'
import { useDebounced, useRouteQuote } from '@/features/routes/use-route-quotes'
import { useBchWallet } from '@/features/wallets/bch-wallet'
import { useOutsideWallets } from '@/features/wallets/outside-wallets'
import { prepareTon } from '@/features/wallets/ton-wallet'
import { useBalances } from '@/features/wallets/use-balances'
import { toTokenAddress } from '@/lib/bch/address'
import { maxPayment } from '@/lib/bch/tx'
import { coinId } from '@/lib/coins'
import { CHAINS, connects, type WalletKind } from '@/lib/constants/chains'
import { SWAP_ON_ARRIVAL } from '@/lib/constants/features'
import { arrivalsReady } from '@/lib/engine/arrival-terms'
import { bchForTokenSwap, sellableForTokenSwap } from '@/lib/engine/cauldron-fees'
import {
  costInReceiveUnits,
  payUnitUsd,
  type RouteCosts,
  receiveUnitUsd,
  routeCosts,
} from '@/lib/engine/costs'
import { pairSides } from '@/lib/engine/pair'
import { type OutsideCosts, rankRoutes } from '@/lib/engine/rank'
import type { Pair, QuoteRequest, Route, RouteOutcome, RouteVia, SwapAddresses } from '@/lib/engine/types'
import { minimumToShow } from '@/lib/format'
import { checkRecipient } from '@/lib/recipient'
import { onFill } from './fill'
import { INITIAL_STATE, paramsFromState, stateFromParams, swapReducer } from './state'
import { useRelay } from './use-relay'
import { useSponsor } from './use-sponsor'

const SLIPPAGE_KEY = 'hashi_slippage_bps'
const USD_MINIMUM_ROOM = 1.005

function storedSlippage(): number | undefined {
  try {
    const value = Number(localStorage.getItem(SLIPPAGE_KEY))
    return Number.isInteger(value) && value > 0 && value <= 5000 ? value : undefined
  } catch {
    return undefined
  }
}

function toBase(text: string, decimals: number): bigint {
  try {
    return text ? parseUnits(text, decimals) : 0n
  } catch {
    return 0n
  }
}

/** A minimum a provider states in dollars, restated in the coin that is paid, with room for the price to move. */
function minimumInCoin(outcome: RouteOutcome, price: number | undefined, decimals: number): RouteOutcome {
  if (outcome.ok || outcome.minimumUsd === undefined || !price) return outcome
  const units = (outcome.minimumUsd / price) * USD_MINIMUM_ROOM * 10 ** decimals
  return { ...outcome, minimum: BigInt(Math.ceil(units)) }
}

/** What the big button does next; the first thing missing wins. */
export type SwapStep =
  | { kind: 'enter-amount' }
  | { kind: 'connect-outside'; wallet: WalletKind }
  | { kind: 'connect-bch' }
  | { kind: 'insufficient'; symbol: string }
  | { kind: 'insufficient-gas'; symbol: string; chain: string }
  /** PUSD ⇄ MUSD: the trade needs a little plain BCH for its network fee. */
  | { kind: 'needs-bch-fee'; sats: bigint }
  | { kind: 'finding' }
  /** Every route that could carry the pair wants more: the smallest of their minimums, as an amount to type. */
  | { kind: 'below-minimum'; amount: string; symbol: string }
  | { kind: 'no-route'; message: string }
  | { kind: 'needs-refund' }
  | { kind: 'needs-recipient' }
  | { kind: 'review'; needsGasless?: boolean }

/**
 * Everything the swap card shows, derived from its state: every route that carries the pair priced live (each on
 * its own: the two bridges, or Cauldron alone when both sides are on Bitcoin Cash), ranked by what the person keeps
 * after gas, plus balances, dollar values and the next step. Quotes run before any wallet is connected (with
 * addresses nobody controls), so prices are visible from the first keystroke.
 */
export function useSwap(initialParams: URLSearchParams, { syncUrl = true }: { syncUrl?: boolean } = {}) {
  const [state, dispatch] = useReducer(swapReducer, initialParams, (params) => stateFromParams(params))
  const outside = useOutsideWallets()
  const bch = useBchWallet()
  const balances = useBalances()
  const prices = usePrices()

  // The person's saved slippage, once the page is in the browser.
  useEffect(() => {
    const bps = storedSlippage()
    if (bps && bps !== INITIAL_STATE.slippageBps) dispatch({ type: 'slippage', bps })
  }, [])
  useEffect(() => {
    try {
      localStorage.setItem(SLIPPAGE_KEY, String(state.slippageBps))
    } catch {
      // Private mode: the choice still applies to this visit.
    }
  }, [state.slippageBps])

  // The card that owns the address bar is the one the wallet panel fills.
  useEffect(() => {
    if (!syncUrl) return
    return onFill((fill) => {
      if ('query' in fill) return dispatch({ type: 'load', params: new URLSearchParams(fill.query) })
      dispatch({ type: 'pick', side: 'pay', asset: fill.pay })
      dispatch({ type: 'payBy', value: 'wallet' })
    })
  }, [syncUrl])

  const { direction, coin, bchAsset, bchFrom } = state
  const pair = useMemo<Pair>(
    () =>
      direction === 'local' ? { direction, from: bchFrom, to: bchAsset } : { direction, coin, bchAsset },
    [direction, coin, bchAsset, bchFrom],
  )
  const local = direction === 'local'
  const stableChain = CHAINS[coin.chain]
  /** The other chain's wallet family: it pays going in, and is paid coming out. */
  const outsideKind = stableChain.kind
  const wallet = connects(outsideKind) ? outsideKind : undefined
  const outsideAddress = wallet && outside.addresses[wallet]

  const sides = useMemo(() => pairSides(pair), [pair])
  const pay = { ...sides.pay, key: sides.pay.coin ? coinId(sides.pay.coin) : sides.pay.symbol }
  const receive = sides.receive

  // A custom recipient replaces the destination wallet: plain BCH going in, or the other chain's coin coming out. A swap
  // that stays on Bitcoin Cash lands in the wallet that signs it.
  const recipientAllowed = direction === 'out' || (direction === 'in' && bchAsset === 'BCH')
  const destinationKind = direction === 'in' ? 'bch' : outsideKind
  const recipient =
    state.recipient.trim() && recipientAllowed ? checkRecipient(destinationKind, state.recipient) : undefined
  const customTo = recipient?.ok ? recipient.address : undefined

  // Into Bitcoin Cash, sent from an exchange or any wallet: no wallet on the paying side, and the refund address the
  // person gives (their connected wallet's, if one is connected) stands where that wallet's address would.
  const selfSend = direction === 'in' && (state.payBy === 'send' || !wallet)
  // Out of Bitcoin Cash to an address typed in (a wallet or an exchange): no wallet to connect on that side. An
  // address set in settings counts too.
  const toAddress =
    direction === 'out' && (state.receiveBy === 'address' || !wallet || Boolean(state.recipient.trim()))
  const refundText = state.refundTo.trim() || outsideAddress || ''
  const refundCheck = selfSend && refundText ? checkRecipient(outsideKind, refundText) : undefined
  const refundTo = refundCheck?.ok ? refundCheck.address : undefined

  const bchPlain = direction === 'in' && customTo ? customTo : bch.receive?.plain
  const bchToken = direction === 'in' && customTo ? toTokenAddress(customTo) : bch.receive?.token
  const stableSide = direction === 'out' && customTo ? customTo : selfSend ? refundTo : outsideAddress
  const addresses = useMemo<SwapAddresses | undefined>(() => {
    if (!bchPlain || !bchToken) return undefined
    if (local) return { bchPlain, bchToken }
    return stableSide ? { stableSide, bchPlain, bchToken } : undefined
  }, [local, stableSide, bchPlain, bchToken])

  const amountText = useDebounced(state.amount)
  const typedDecimals = state.exact === 'pay' ? pay.decimals : receive.decimals
  const amount = toBase(amountText, typedDecimals)

  // The address bar describes the swap on screen, so it can be shared or bookmarked. It follows the settled
  // amount, not each keystroke: Next.js treats every replaceState as a navigation and re-renders the app tree.
  const query = paramsFromState({ ...state, amount: amountText })
  useEffect(() => {
    if (syncUrl) window.history.replaceState(window.history.state, '', `${window.location.pathname}?${query}`)
  }, [query, syncUrl])
  // Into PUSD or MUSD in one approval needs Hashi's keeper; when it is down, routes are priced and counted the way
  // they will run (the bridge pays the wallet, and the trade takes a second approval).
  const keeper = useQuery({
    queryKey: ['arrivals-ready'],
    queryFn: ({ signal }) => arrivalsReady(signal),
    enabled: SWAP_ON_ARRIVAL && pair.direction === 'in' && pair.bchAsset !== 'BCH',
    staleTime: 60_000,
  })
  const swapContract = keeper.data !== false
  const req = useMemo<QuoteRequest | null>(
    () =>
      amount > 0n
        ? {
            pair,
            amount,
            exact: state.exact,
            slippageBps: state.slippageBps,
            ...(addresses ? { addresses } : {}),
            ...(swapContract ? {} : { swapContract: false }),
          }
        : null,
    [pair, amount, state.exact, state.slippageBps, addresses, swapContract],
  )
  // Each provider answers only for pairs it carries; the others stay idle.
  const near = useRouteQuote('near', req, prices)
  const thor = useRouteQuote('thorchain', req, prices)
  const cauldron = useRouteQuote('cauldron', req, prices)
  const queries = { near, thorchain: thor, cauldron } as const

  const depositFees = useDepositFees(
    direction === 'in' ? coin : undefined,
    prices,
    selfSend ? undefined : outsideAddress,
  )
  // Gasless: USDC on Base through NEAR Intents, when Hashi's relayer holds Base ETH to pay for it.
  const relay = useRelay()
  const gaslessAvailable =
    direction === 'in' && coin.chain === 'base' && coin.symbol === 'USDC' && relay.data?.funded === true
  // Gas on us on Bitcoin Cash: whatever the Bitcoin Cash wallet signs (a send to a bridge, a Cauldron trade), Hashi's
  // fee wallet pays its network fee, when it can right now.
  const sponsor = useSponsor()
  const bchGasPaid = direction !== 'in' && sponsor.data?.funded === true

  /** Gas on the paying chain before a bridge takes over; none on a Cauldron-only route. */
  const gasUsd = useCallback(
    (provider: RouteVia) => (provider === 'cauldron' ? undefined : depositFees[provider]?.usd),
    [depositFees],
  )

  const ranked = useMemo(() => {
    // THORChain reads its instructions inside the payment itself, which a plain send has no room for.
    const thorOutcome: RouteOutcome | undefined =
      selfSend && thor.data?.ok
        ? {
            ok: false,
            provider: 'thorchain',
            reason: 'unsupported',
            message: 'Needs a connected wallet',
          }
        : thor.data
    const outcomes = [near.data, thorOutcome, cauldron.data]
      .filter((o): o is RouteOutcome => Boolean(o))
      .map((o) => minimumInCoin(o, prices?.[pay.symbol], pay.decimals))
    const sending: OutsideCosts = {}
    for (const outcome of outcomes) {
      if (!outcome.ok || !prices) continue
      const { route } = outcome
      const fee = gasUsd(route.provider)
      const units = fee === undefined ? undefined : costInReceiveUnits(route, prices, fee)
      if (units !== undefined) sending[route.provider] = units
    }
    return rankRoutes(outcomes, sending)
  }, [near.data, thor.data, cauldron.data, gasUsd, prices, selfSend, pay.symbol, pay.decimals])

  const selected: Route | undefined =
    ranked.routes.find((r) => r.provider === state.provider) ?? ranked.routes[0]
  const costs = useMemo(() => {
    const byProvider: Partial<Record<RouteVia, RouteCosts | undefined>> = {}
    if (!prices) return byProvider
    for (const route of ranked.routes) {
      byProvider[route.provider] = routeCosts(route, prices, gasUsd(route.provider), {
        bchFeePaid: bchGasPaid,
      })
    }
    return byProvider
  }, [ranked.routes, prices, gasUsd, bchGasPaid])

  const payBalance = balances.assets.get(pay.key)
  const typed = toBase(state.amount, typedDecimals)
  /** What the person would pay: as typed, or worked out from what they want to receive (once a route is priced). */
  const payAmount = state.exact === 'pay' ? typed : selected?.amountIn
  // Dollar values: a coin elsewhere or BCH from its live price; PUSD and MUSD from Cauldron's price on the route.
  const payUnit =
    selected && prices
      ? payUnitUsd(selected, prices)
      : pay.coin || pay.symbol === 'BCH'
        ? (prices?.[pay.symbol] ?? Number.NaN) / 10 ** pay.decimals
        : undefined
  const payUsd =
    payUnit === undefined || payAmount === undefined || Number.isNaN(payUnit)
      ? undefined
      : Number(payAmount) * payUnit
  const receiveUnit = selected && prices ? receiveUnitUsd(selected, prices) : undefined
  const receiveUsd =
    selected && receiveUnit !== undefined ? Number(selected.amountOut) * receiveUnit : undefined

  /**
   * Max: the whole balance, except that a BCH send to a bridge keeps back its network fee, worked out from the coins
   * it spends (every coin adds to it), and a PUSD ⇄ MUSD trade keeps back Cauldron's 0.1%, which is paid in the sold
   * token on top. (A Cauldron trade from BCH takes its fees out of the amount; one into BCH, out of the proceeds.)
   * With gas on us, Hashi pays the send's fee, so Max sends every sat of plain BCH. A network's own coin (ETH, SOL…)
   * keeps back its sending fee with room to spare, on whichever route asks for more.
   */
  const scanned = bch.scan.data
  const bchPayable = useMemo(
    () =>
      scanned
        ? bchGasPaid
          ? scanned.utxos.reduce((sum, c) => (c.token ? sum : sum + c.value), 0n)
          : maxPayment(scanned.utxos)
        : undefined,
    [scanned, bchGasPaid],
  )
  const tokenSwap = local && bchFrom !== 'BCH' && bchAsset !== 'BCH'
  const paysOwnCoin = direction === 'in' && coin.address === null
  const keep = Object.values(depositFees).reduce((most, f) => (f.keep > most ? f.keep : most), 0n)
  const max =
    payBalance === undefined || (paysOwnCoin && keep === 0n)
      ? undefined
      : paysOwnCoin
        ? payBalance > keep
          ? payBalance - keep
          : 0n
        : direction === 'out' && bchAsset === 'BCH'
          ? (bchPayable ?? 0n)
          : tokenSwap
            ? sellableForTokenSwap(payBalance)
            : payBalance

  const step = useMemo<SwapStep>(() => {
    if (typed <= 0n) return { kind: 'enter-amount' }
    if (direction === 'local') {
      if (!bch.receive) return { kind: 'connect-bch' }
    } else if (direction === 'in') {
      if (!outsideAddress && !selfSend && wallet) return { kind: 'connect-outside', wallet }
      if (!customTo && !bch.receive) return { kind: 'connect-bch' }
      if (selfSend && !refundTo) return { kind: 'needs-refund' }
    } else {
      if (!bch.receive) return { kind: 'connect-bch' }
      if (!customTo && toAddress) return { kind: 'needs-recipient' }
      if (!customTo && !outsideAddress && wallet) return { kind: 'connect-outside', wallet }
    }
    // A network's own coin may go past Max, down to its real fee (checked below): Max only leaves room for a busy hour.
    const spendable = paysOwnCoin ? payBalance : max
    if (!selfSend && spendable !== undefined && payAmount !== undefined && payAmount > spendable)
      return { kind: 'insufficient', symbol: pay.symbol }
    if (!selected) {
      const pending =
        (near.isFetching && !near.data) ||
        (thor.isFetching && !thor.data) ||
        (cauldron.isFetching && !cauldron.data) ||
        amount !== typed
      if (pending) return { kind: 'finding' }
      const minimums = ranked.unavailable.flatMap((o) =>
        o.reason === 'below-minimum' && o.minimum !== undefined ? [o.minimum] : [],
      )
      if (minimums.length) {
        const [least = 0n] = minimums.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
        const amount = formatUnits(minimumToShow(least, pay.decimals, pay.symbol), pay.decimals)
        return { kind: 'below-minimum', amount, symbol: pay.symbol }
      }
      const first = ranked.unavailable[0]
      return { kind: 'no-route', message: first?.message ?? 'No route for this pair right now' }
    }
    if (tokenSwap && selected.cauldron && !bchGasPaid) {
      // No BCH comes out of a token-for-token trade, so the network fee is paid from plain BCH in the wallet.
      const need = bchForTokenSwap(selected.cauldron.pools)
      const plain = balances.assets.get('BCH')
      if (plain !== undefined && plain < need) return { kind: 'needs-bch-fee', sats: need }
    }
    // Sent from outside Hashi, the gas on the paying chain is the sender's own business.
    if (direction === 'in' && selected.provider !== 'cauldron' && !selfSend) {
      const fee = depositFees[selected.provider]
      const native = balances.native.get(coin.chain)
      const needed = fee ? (fee.needs ?? fee.native) + (paysOwnCoin ? selected.amountIn : 0n) : 0n
      if (fee && native !== undefined && native < needed) {
        // No ETH for gas: the relayer can still carry a NEAR deposit of Base USDC.
        if (gaslessAvailable && selected.provider === 'near') return { kind: 'review', needsGasless: true }
        return { kind: 'insufficient-gas', symbol: fee.nativeSymbol, chain: stableChain.name }
      }
    }
    return { kind: 'review' }
  }, [
    typed,
    direction,
    outsideAddress,
    wallet,
    customTo,
    bch.receive,
    payBalance,
    payAmount,
    paysOwnCoin,
    max,
    pay.symbol,
    pay.decimals,
    selected,
    near.isFetching,
    near.data,
    thor.isFetching,
    thor.data,
    cauldron.isFetching,
    cauldron.data,
    tokenSwap,
    amount,
    ranked.unavailable,
    depositFees,
    balances.native,
    balances.assets,
    coin.chain,
    stableChain.name,
    gaslessAvailable,
    bchGasPaid,
    selfSend,
    refundTo,
    toAddress,
  ])

  // TON's connect window is a big download: fetched while the person is still typing the amount.
  const tonNext = wallet === 'ton' && !outsideAddress && !outside.checking
  useEffect(() => {
    if (tonNext) prepareTon()
  }, [tonNext])

  return {
    state,
    dispatch,
    pair,
    pay,
    receive,
    outsideKind,
    /** The wallet family that pays or is paid on the other chain. */
    wallet,
    outsideAddress,
    recipientAllowed,
    recipient,
    addresses,
    req,
    queries,
    ranked,
    selected,
    costs,
    depositFees,
    prices,
    balances,
    payBalance,
    payAmount,
    payUsd,
    receiveUsd,
    /** The most the paying wallet can send, its network fee kept back; undefined until its balance is known. */
    max,
    step,
    gaslessAvailable,
    /** Gas on us: Hashi pays the Bitcoin Cash network fee of what the Bitcoin Cash wallet signs. */
    bchGasPaid,
    /** Into Bitcoin Cash, sent by the person from an exchange or any wallet (see SwapState.payBy). */
    selfSend,
    /** Out of Bitcoin Cash to a typed address instead of a connected wallet (see SwapState.receiveBy). */
    toAddress,
    /** Sending it yourself: the refund address as given (or the connected wallet's), and whether it is valid. */
    refundText,
    refundCheck,
    updating: Boolean(selected && (amount !== typed || queries[selected.provider].isPlaceholderData)),
  }
}

export type Swap = ReturnType<typeof useSwap>
