// Quotes for the card from Hashi's own engine (apps/web/lib), run on the server: the same routes, ranking, fee
// lines, approval counts and number formats hashi.cash shows. Bundled for Node by build.mjs.

import { formatUnits } from 'viem'
import { COIN_GROUPS, coinId } from '../../web/lib/coins'
import {
  BCH_ASSETS,
  type BchAssetId,
  isDollarCoin,
  OUTSIDE_COINS,
  type OutsideCoin,
} from '../../web/lib/constants/assets'
import { CHAINS } from '../../web/lib/constants/chains'
import { costInReceiveUnits, depositGas, routeCosts } from '../../web/lib/engine/costs'
import { quoteRoute } from '../../web/lib/engine/quote'
import { type OutsideCosts, rankRoutes } from '../../web/lib/engine/rank'
import { slippageFor } from '../../web/lib/engine/slippage'
import { PROVIDERS, type ProviderId, type RouteOutcome } from '../../web/lib/engine/types'
import {
  displayDecimals,
  formatAmount,
  formatDuration,
  formatUsd,
  minimumToShow,
  plainNumber,
} from '../../web/lib/format'
import { gasPrice } from './rpc'
import { contractsReady, relayerFunded, sponsorFunded, usdPrices } from './site'

/**
 * The review's "at least": the bridge's own minimum less a small margin, because prices drift in the seconds between
 * the review and Start. The server holds the swap to exactly this number (engine/swaps/start.ts).
 */
const FLOOR_MARGIN_BPS = 50n
const reviewFloor = (minimum: bigint) => (minimum * (10_000n - FLOOR_MARGIN_BPS)) / 10_000n

export const COIN_IDS = OUTSIDE_COINS.map(coinId)
/** "USDC (Base, Ethereum, …), USDT (…)": the coins on other networks, for the model. */
export const COINS_IN_WORDS = COIN_GROUPS.map(
  ({ symbol, coins }) => `${symbol} (${coins.map((c) => CHAINS[c.chain].name).join(', ')})`,
).join(', ')
export const BCH_IDS = Object.keys(BCH_ASSETS) as BchAssetId[]
const PRICED = ['BCH', ...new Set(OUTSIDE_COINS.map((c) => c.symbol))]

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
  /** review-dialog.tsx: the least that can arrive (Hashi's own slippage), the rate, and each fee in dollars. */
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
  /**
   * The deposit's gas in the paying chain's coin (wei): a wallet holding less can't send it (Pay no gas stays on where
   * it's offered), and Max on that coin itself keeps it back.
   */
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
  /** Into Bitcoin Cash (a coin elsewhere pays), or out of it (BCH, PUSD or MUSD pays). */
  direction: 'in' | 'out'
  pay: { symbol: string; chain: string; chainName: string; caption: string }
  receive: { symbol: string; chain: string; chainName: string; caption: string }
  routes: CardRoute[]
  unavailable: {
    provider: ProviderId
    name: string
    reason: string
    label: string
    message: string
    /** Too small for it: the least it takes, as typed into the amount. */
    minimum?: string
  }[]
  /** One-approval PUSD/MUSD (hashi.cash's swap-contract keeper is running): the card can start token swaps. */
  contracts: boolean
  /** Pay no gas is offered (USDC on Base through NEAR, while the relayer is funded). */
  gasless: boolean
  /** Gas on us: hashi.cash's fee wallet pays the Bitcoin Cash network fee of what the paired wallet signs. */
  bchGasPaid: boolean
  /** Live dollar prices of every coin Hashi moves, so the coin list can value what the wallets hold. */
  prices: Record<string, number>
  quotedAt: number
}

function findCoin(id: string): OutsideCoin {
  const coin = OUTSIDE_COINS.find((s) => `${s.symbol}.${s.chain}` === id)
  if (!coin) throw new Error(`Hashi doesn't take ${id}`)
  return coin
}

/** One side of a swap: a coin on its network, or BCH, PUSD or MUSD on Bitcoin Cash. */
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
  const coin = findCoin(id)
  const chainName = CHAINS[coin.chain].name
  return {
    kind: 'outside' as const,
    coin,
    symbol: coin.symbol,
    chain: coin.chain,
    chainName,
    decimals: coin.decimals,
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

const ONE_OF_EACH = 'Hashi swaps between Bitcoin Cash and a coin on another network: pick one of each.'

/** "$100 of ETH" as ETH, at the live price: a dollar coin is a dollar, as the quick amounts on hashi.cash count it. */
async function worthOf(dollars: number | undefined, side: { symbol: string; decimals: number }) {
  if (dollars === undefined) throw new Error('Say how much: an amount of the coin, or dollars.')
  if (isDollarCoin(side.symbol)) return plainNumber(dollars)
  const price = (await usdPrices())[side.symbol]
  if (!price)
    throw new Error(`No live price for ${side.symbol} right now: give the amount in ${side.symbol}.`)
  const places = Math.min(side.decimals, displayDecimals(side.symbol))
  return plainNumber(Number((dollars / price).toFixed(places)))
}

/** An amount cut to the places its coin is shown in, never rounded up; dollars always show their cents. */
function shown(base: bigint, side: { symbol: string; decimals: number }) {
  if (!isDollarCoin(side.symbol)) return formatAmount(base, side.decimals, displayDecimals(side.symbol))
  const [whole, cents = ''] = formatAmount(base, side.decimals, 2).split('.')
  return `${whole}.${cents.padEnd(2, '0')}`
}

/** THORChain takes a deposit only through a wallet's own call, which a coin sent by hand can't make. */
const SENT_BY_HAND: RouteOutcome = {
  ok: false,
  provider: 'thorchain',
  reason: 'unsupported',
  message: 'Needs a connected wallet',
}

/**
 * Every route for one swap, priced by Hashi's engine: into Bitcoin Cash (a coin elsewhere pays) or out of it (BCH, PUSD
 * or MUSD pays, as hashi.cash's flip does). `asked` is how much of what is paid, or that many dollars' worth of it.
 */
export async function quoteCard(
  from: string,
  to: string,
  asked: { amount?: number | undefined; dollars?: number | undefined },
): Promise<CardQuote> {
  const pay = sideOf(from)
  const receive = sideOf(to)
  const amount = asked.amount === undefined ? await worthOf(asked.dollars, pay) : plainNumber(asked.amount)
  const direction: 'in' | 'out' = pay.kind === 'outside' ? 'in' : 'out'
  const coin = pay.kind === 'outside' ? pay.coin : receive.kind === 'outside' ? receive.coin : undefined
  const bchAsset = pay.kind === 'bch' ? pay.asset : receive.kind === 'bch' ? receive.asset : undefined
  if (!coin || !bchAsset) throw new Error(ONE_OF_EACH)
  const chain = CHAINS[coin.chain]
  // Approvals are counted as hashi.cash counts them: into PUSD or MUSD, one with a swap contract (keeper running).
  const tokenIn = direction === 'in' && bchAsset !== 'BCH'
  const [contracts, funded, bchGasPaid] = await Promise.all([
    tokenIn ? contractsReady() : false,
    direction === 'in' ? relayerFunded() : false,
    // Gas on us: out of Bitcoin Cash, Hashi's fee wallet pays the network fee of what the wallet signs.
    direction === 'out' ? sponsorFunded() : false,
  ])
  const req = {
    pair: { direction, coin, bchAsset },
    amount: toBase(amount, pay.decimals),
    slippageBps: slippageFor(direction),
    swapContract: contracts,
  }
  // Paying from an EVM chain costs its gas; paying from Bitcoin Cash, its (tiny) network fee, which the engine adds.
  const evmChainId =
    direction === 'in' && 'evmChainId' in chain ? (chain.evmChainId as number | undefined) : undefined
  const [outcomes, usd, gas] = await Promise.all([
    Promise.all([
      quoteRoute('near', req),
      // The card connects EVM wallets; from any other network the coin is sent by hand.
      direction === 'in' && chain.kind !== 'evm' ? SENT_BY_HAND : quoteRoute('thorchain', req),
    ]),
    usdPrices(),
    evmChainId ? gasPrice(evmChainId) : Promise.resolve(undefined),
  ])
  const nativeUsd = usd[chain.nativeSymbol]
  const gasUnits = (provider: ProviderId) => (direction === 'in' ? depositGas(provider, coin) : undefined)
  /** The deposit's gas in dollars, which the person pays on top of the quote. */
  const gasUsd = (provider: ProviderId) => {
    const units = gasUnits(provider)
    return units !== undefined && gas !== undefined && nativeUsd !== undefined
      ? (Number(units * gas) / 1e18) * nativeUsd
      : undefined
  }
  // As hashi.cash ranks them: gas counts against a route, so the best return is what the person really keeps.
  const onTop: OutsideCosts = {}
  for (const outcome of outcomes) {
    if (!outcome.ok) continue
    const fee = gasUsd(outcome.route.provider as ProviderId)
    const units = fee === undefined ? undefined : costInReceiveUnits(outcome.route, usd, fee)
    if (units !== undefined) onTop[outcome.route.provider] = units
  }
  const ranked = rankRoutes(outcomes, onTop)
  const routes = ranked.routes.map((route): CardRoute => {
    const provider = route.provider as ProviderId
    const units = gasUnits(provider)
    const costs = routeCosts(route, usd, gasUsd(provider), { bchFeePaid: bchGasPaid })
    return {
      provider,
      name: PROVIDERS[provider].name,
      via: route.cauldron ? PROVIDERS.cauldron.name : null,
      amountOut: shown(route.amountOut, receive),
      unit: receive.symbol,
      eta: formatDuration(route.etaSeconds),
      fees: costs ? `${formatUsd(costs.totalUsd)} in fees` : null,
      approvals: `${route.signatures} ${route.signatures === 1 ? 'approval' : 'approvals'}`,
      usdIn: costs ? formatUsd(costs.valueInUsd) : null,
      usdOut: costs ? formatUsd(costs.valueOutUsd) : null,
      best: ranked.bestReturn === provider,
      fastest: ranked.fastest === provider,
      atLeast: shown(reviewFloor(route.minAmountOut), receive),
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
      gasWei: units !== undefined && gas !== undefined ? (units * gas).toString() : null,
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
      ...(u.reason === 'below-minimum' && u.minimum !== undefined
        ? { minimum: formatUnits(minimumToShow(u.minimum, pay.decimals, pay.symbol), pay.decimals) }
        : {}),
    })),
    contracts: !tokenIn || contracts,
    gasless: funded && coin.chain === 'base' && coin.symbol === 'USDC',
    bchGasPaid,
    prices: Object.fromEntries(PRICED.flatMap((s) => (usd[s] === undefined ? [] : [[s, usd[s] as number]]))),
    quotedAt: Date.now(),
  }
}
