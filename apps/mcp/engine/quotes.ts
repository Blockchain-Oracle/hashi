// Quotes for the card from Hashi's own engine (apps/web/lib), run on the server: the same routes, ranking, fee
// lines, approval counts and number formats hashi.cash shows. Bundled for Node by build.mjs.

import { BCH_ASSETS, type BchAssetId, OUTSIDE_COINS, type OutsideCoin } from '../../web/lib/constants/assets'
import { CHAINS } from '../../web/lib/constants/chains'
import { depositGas, routeCosts } from '../../web/lib/engine/costs'
import { quoteRoute } from '../../web/lib/engine/quote'
import { rankRoutes } from '../../web/lib/engine/rank'
import { PROVIDERS, type ProviderId } from '../../web/lib/engine/types'
import { displayDecimals, formatAmount, formatDuration, formatUsd } from '../../web/lib/format'
import { gasPrice } from './rpc'
import { contractsReady, relayerFunded, sponsorFunded, usdPrices } from './site'

/**
 * The review's "at least": the bridge's own minimum less a small margin, because prices drift in the seconds between
 * the review and Start. The server holds the swap to exactly this number (engine/swaps/start.ts).
 */
const FLOOR_MARGIN_BPS = 50n
const reviewFloor = (minimum: bigint) => (minimum * (10_000n - FLOOR_MARGIN_BPS)) / 10_000n

export const STABLE_IDS = OUTSIDE_COINS.map((s) => `${s.symbol}.${s.chain}`)
export const BCH_IDS = Object.keys(BCH_ASSETS) as BchAssetId[]

export interface CardRoute {
  provider: ProviderId
  name: string
  via: string | null
  amountOut: string
  unit: string
  eta: string
  fees: string | null
  approvals: string
  /** What the amount paid and the amount received are worth, as route-list.tsx and asset-panel.tsx show them. */
  usdIn: string | null
  usdOut: string | null
  best: boolean
  fastest: boolean
  /** review-dialog.tsx: the least that can arrive (1% slippage), the rate, and each fee in dollars. */
  atLeast: string
  /** The same least, in base units: the card sends it back with Start, and a worse live price is refused. */
  atLeastBase: string
  rate: string
  feeLines: { id: 'bridge' | 'cauldron' | 'network'; usd: string; paidByHashi?: true }[]
  feeTotal: string | null
  /** The total when Pay no gas is on: Hashi pays the paying chain's gas. */
  feeTotalGasless: string | null
  /** The paying chain's gas in dollars, which Pay no gas takes off the total. */
  networkUsd: number | null
  /** The deposit's gas in the paying chain's coin (wei): a wallet holding less can't send it, so Pay no gas stays on. */
  gasWei: string | null
}

/** route-list.tsx's words for a route that can't run. */
const REASON = {
  halted: 'Paused',
  'below-minimum': 'Too small',
  unsupported: 'Not offered',
  'no-liquidity': 'Low liquidity',
  error: 'Unavailable',
} as const

export interface CardQuote {
  from: string
  to: string
  amount: string
  /** Into Bitcoin Cash (a stablecoin pays), or out of it (BCH, PUSD or MUSD pays). */
  direction: 'in' | 'out'
  pay: { symbol: string; chain: string; chainName: string; caption: string }
  receive: { symbol: string; chain: string; chainName: string; caption: string }
  routes: CardRoute[]
  unavailable: { provider: ProviderId; name: string; reason: string; label: string; message: string }[]
  /** One-approval PUSD/MUSD (hashi.cash's swap-contract keeper is running): the card can start token swaps. */
  contracts: boolean
  /** Pay no gas is offered (USDC on Base through NEAR, while the relayer is funded). */
  gasless: boolean
  /** Gas on us: hashi.cash's fee wallet pays the Bitcoin Cash network fee of what the paired wallet signs. */
  bchGasPaid: boolean
  /** Live dollar prices of BCH, USDC and USDT, so the token picker can value what the wallets hold. */
  prices: Record<string, number>
  quotedAt: number
}

function findStable(id: string): OutsideCoin {
  const stable = OUTSIDE_COINS.find((s) => `${s.symbol}.${s.chain}` === id)
  if (!stable) throw new Error(`Hashi doesn't take ${id}`)
  return stable
}

/** One side of a swap: a stablecoin on its chain, or BCH, PUSD or MUSD on Bitcoin Cash. */
export function sideOf(id: string) {
  if (id in BCH_ASSETS) {
    const asset = id as BchAssetId
    return {
      kind: 'bch' as const,
      asset,
      symbol: asset,
      chain: 'bch',
      chainName: 'Bitcoin Cash',
      decimals: asset === 'BCH' ? 8 : BCH_ASSETS[asset].decimals,
      // swap-card.tsx panelAsset(): "on Bitcoin Cash" for BCH, "MoriaUSD on Bitcoin Cash" for a token.
      caption: asset === 'BCH' ? 'on Bitcoin Cash' : `${BCH_ASSETS[asset].name} on Bitcoin Cash`,
    }
  }
  const stable = findStable(id)
  const chainName = CHAINS[stable.chain].name
  return {
    kind: 'stable' as const,
    stable,
    symbol: stable.symbol,
    chain: stable.chain,
    chainName,
    decimals: stable.decimals,
    caption: `on ${chainName}`,
  }
}

function toBase(amount: string, decimals: number): bigint {
  const [whole = '0', fraction = ''] = amount.split('.')
  return BigInt(whole + fraction.padEnd(decimals, '0').slice(0, decimals))
}

/** review-dialog.tsx rate(): "1 USDC = 0.0021 BCH". */
function rateText(
  amountIn: bigint,
  inDecimals: number,
  inSymbol: string,
  amountOut: bigint,
  outDecimals: number,
  outSymbol: string,
) {
  const inn = Number(amountIn) / 10 ** inDecimals
  if (!inn) return ''
  const per = Number(amountOut) / 10 ** outDecimals / inn
  const digits = per >= 100 ? 2 : per >= 1 ? 4 : 8
  return `1 ${inSymbol} = ${per.toLocaleString('en-US', { maximumFractionDigits: digits })} ${outSymbol}`
}

/**
 * Every route for one swap, priced by Hashi's engine: into Bitcoin Cash (a stablecoin pays) or out of it (BCH, PUSD or
 * MUSD pays a stablecoin, as hashi.cash's flip does).
 */
export async function quoteCard(from: string, to: string, amount: string): Promise<CardQuote> {
  const pay = sideOf(from)
  const receive = sideOf(to)
  if (pay.kind === receive.kind)
    throw new Error('Hashi swaps between a stablecoin and Bitcoin Cash: pick one of each.')
  const direction: 'in' | 'out' = pay.kind === 'stable' ? 'in' : 'out'
  const stable = pay.kind === 'stable' ? pay.stable : receive.kind === 'stable' ? receive.stable : undefined
  const bchAsset = pay.kind === 'bch' ? pay.asset : receive.kind === 'bch' ? receive.asset : undefined
  if (!stable || !bchAsset) throw new Error('Hashi swaps between a stablecoin and Bitcoin Cash')
  const chain = CHAINS[stable.chain]
  // Approvals are counted as hashi.cash counts them: into PUSD or MUSD, one with a swap contract (keeper running).
  const tokenIn = direction === 'in' && bchAsset !== 'BCH'
  const [contracts, funded, bchGasPaid] = await Promise.all([
    tokenIn ? contractsReady() : false,
    direction === 'in' ? relayerFunded() : false,
    // Gas on us: out of Bitcoin Cash, Hashi's fee wallet pays the network fee of what the wallet signs.
    direction === 'out' ? sponsorFunded() : false,
  ])
  const req = {
    pair: { direction, coin: stable, bchAsset },
    amount: toBase(amount, pay.decimals),
    slippageBps: 100,
    swapContract: contracts,
  }
  // Paying from an EVM chain costs its gas; paying from Bitcoin Cash, its (tiny) network fee, which the engine adds.
  const evmChainId =
    direction === 'in' && 'evmChainId' in chain ? (chain.evmChainId as number | undefined) : undefined
  const [outcomes, usd, gas] = await Promise.all([
    Promise.all((['near', 'thorchain'] as const).map((p) => quoteRoute(p, req))),
    usdPrices(),
    evmChainId ? gasPrice(evmChainId) : Promise.resolve(undefined),
  ])
  const ranked = rankRoutes(outcomes)
  const nativeUsd = usd[chain.nativeSymbol]
  /** Dollars always show their cents (48.90 MUSD, 48.90 USDC, as the swap screen does); BCH keeps up to 8 places. */
  const out = (base: bigint) =>
    receive.symbol === 'BCH'
      ? formatAmount(base, receive.decimals, displayDecimals('BCH'))
      : (Number(base) / 10 ** receive.decimals).toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })

  /** The least, rounded down: never shows more than the floor the server holds the swap to. */
  const least = (base: bigint) =>
    receive.symbol === 'BCH' || receive.decimals <= 2
      ? out(base)
      : out((base / 10n ** BigInt(receive.decimals - 2)) * 10n ** BigInt(receive.decimals - 2))

  const routes = ranked.routes.map((route): CardRoute => {
    const provider = route.provider as ProviderId
    const gasUnits = direction === 'in' ? depositGas(provider, stable) : undefined
    const depositUsd =
      gasUnits !== undefined && gas !== undefined && nativeUsd !== undefined
        ? (Number(gasUnits * gas) / 1e18) * nativeUsd
        : undefined
    const costs = routeCosts(route, usd, depositUsd, { bchFeePaid: bchGasPaid })
    return {
      provider,
      name: PROVIDERS[provider].name,
      via: route.cauldron ? PROVIDERS.cauldron.name : null,
      amountOut: out(route.amountOut),
      unit: receive.symbol,
      eta: formatDuration(route.etaSeconds),
      fees: costs ? `${formatUsd(costs.totalUsd)} in fees` : null,
      approvals: `${route.signatures} ${route.signatures === 1 ? 'approval' : 'approvals'}`,
      usdIn: costs ? formatUsd(costs.valueInUsd) : null,
      usdOut: costs ? formatUsd(costs.valueOutUsd) : null,
      best: ranked.bestReturn === provider,
      fastest: ranked.fastest === provider,
      atLeast: least(reviewFloor(route.minAmountOut)),
      atLeastBase: reviewFloor(route.minAmountOut).toString(),
      rate: rateText(
        route.amountIn,
        pay.decimals,
        pay.symbol,
        route.amountOut,
        receive.decimals,
        receive.symbol,
      ),
      feeLines: (costs?.lines ?? []).map((line) => ({
        id: line.id,
        usd: formatUsd(line.usd),
        ...(line.paidByHashi ? { paidByHashi: true } : {}),
      })),
      feeTotal: costs ? formatUsd(costs.totalUsd) : null,
      feeTotalGasless: costs
        ? formatUsd(
            costs.totalUsd -
              (costs.lines.find((line) => line.id === 'network' && !line.paidByHashi)?.usd ?? 0),
          )
        : null,
      networkUsd: costs?.lines.find((line) => line.id === 'network')?.usd ?? null,
      gasWei: gasUnits !== undefined && gas !== undefined ? (gasUnits * gas).toString() : null,
    }
  })

  const view = ({ symbol, chain, chainName, caption }: ReturnType<typeof sideOf>) => ({
    symbol,
    chain,
    chainName,
    caption,
  })
  return {
    from,
    to,
    amount,
    direction,
    pay: view(pay),
    receive: view(receive),
    routes,
    unavailable: ranked.unavailable.map((u) => ({
      provider: u.provider as ProviderId,
      name: PROVIDERS[u.provider].name,
      reason: u.reason,
      label: REASON[u.reason],
      message: u.message,
    })),
    contracts: !tokenIn || contracts,
    gasless: funded && stable.chain === 'base' && stable.symbol === 'USDC',
    bchGasPaid,
    prices: Object.fromEntries(
      ['BCH', 'USDC', 'USDT'].flatMap((s) => (usd[s] === undefined ? [] : [[s, usd[s] as number]])),
    ),
    quotedAt: Date.now(),
  }
}
