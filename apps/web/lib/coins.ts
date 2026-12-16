import {
  BCH_ASSETS,
  type BchAssetId,
  COIN_NAME,
  isDollarCoin,
  OUTSIDE_COINS,
  type OutsideCoin,
  type OutsideSymbol,
} from './constants/assets'
import { CHAINS, type ChainId } from './constants/chains'
import type { UsdPrices } from './engine/costs'

/**
 * Every coin on every network, what the wallets hold of each, and how a list of them is cut up and searched. The coin
 * window, the wallet panel and the chat card (apps/mcp) all list from here.
 */

/** `USDC.base`, `ETH.ethereum`, … for a coin elsewhere; `PUSD`, `MUSD`, `BCH` on Bitcoin Cash. */
export type AssetKey = string

export type PickedAsset = { kind: 'coin'; coin: OutsideCoin } | { kind: 'bch'; id: BchAssetId }

export function coinId(coin: Pick<OutsideCoin, 'symbol' | 'chain'>): AssetKey {
  return `${coin.symbol}.${coin.chain}`
}

export interface Coin {
  key: AssetKey
  asset: PickedAsset
  symbol: OutsideSymbol | BchAssetId
  chain: ChainId
  name: string
  decimals: number
  /** What a search matches: symbol, name, network and contract. */
  text: string
}

export interface HeldCoin {
  coin: Coin
  balance: bigint
  /** Dollars, from a live price; undefined until there is one. */
  usd: number | undefined
}

function coin(entry: Omit<Coin, 'text'>, address: string | null): Coin {
  const words = [entry.symbol, entry.name, CHAINS[entry.chain].name, address ?? '']
  return { ...entry, text: words.join(' ').toLowerCase() }
}

export const BCH_COINS: Coin[] = (['PUSD', 'MUSD', 'BCH'] as const).map((id) =>
  coin(
    {
      key: id,
      asset: { kind: 'bch', id },
      symbol: id,
      chain: 'bch',
      name: BCH_ASSETS[id].name,
      decimals: BCH_ASSETS[id].decimals,
    },
    BCH_ASSETS[id].category,
  ),
)

const OTHER_COINS: Coin[] = OUTSIDE_COINS.map((c) =>
  coin(
    {
      key: coinId(c),
      asset: { kind: 'coin', coin: c },
      symbol: c.symbol,
      chain: c.chain,
      name: COIN_NAME[c.symbol],
      decimals: c.decimals,
    },
    c.address,
  ),
)

export const ALL_COINS: Coin[] = [...BCH_COINS, ...OTHER_COINS]

/** Coins on other networks, each once, in the order people reach for them, with every network it is on. */
export const COIN_GROUPS = (
  ['USDC', 'USDT', 'ETH', 'SOL', 'BTC', 'BNB', 'TRX', 'GRAM', 'USDG', 'POL', 'AVAX'] as const
).map((symbol) => ({
  symbol,
  name: COIN_NAME[symbol],
  coins: OTHER_COINS.filter((c) => c.symbol === symbol),
}))

/** Below this, a balance waits behind "small balances". */
const SMALL_USD = 1

/** What the connected wallets hold, dearest first, and the crumbs apart. */
export function heldCoins(
  balances: { assets: ReadonlyMap<AssetKey, bigint> },
  prices: UsdPrices | undefined,
) {
  const held = ALL_COINS.flatMap((coin): (HeldCoin & { worth: number | undefined })[] => {
    const balance = balances.assets.get(coin.key)
    if (!balance) return []
    const amount = Number(balance) / 10 ** coin.decimals
    const price = prices?.[coin.symbol]
    const usd = price === undefined ? undefined : amount * price
    // For the order only: a dollar coin still waiting for its price counts at face value.
    return [{ coin, balance, usd, worth: usd ?? (isDollarCoin(coin.symbol) ? amount : undefined) }]
  }).sort((a, b) => (b.worth ?? Number.POSITIVE_INFINITY) - (a.worth ?? Number.POSITIVE_INFINITY))
  return {
    main: held.filter((h) => h.worth === undefined || h.worth >= SMALL_USD),
    small: held.filter((h) => h.worth !== undefined && h.worth < SMALL_USD),
  }
}

/** Coins whose symbol, name, network or contract holds every word typed, on one network or all. */
export function searchCoins(query: string, chain: ChainId | null): Coin[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const found = ALL_COINS.filter(
    (c) => (!chain || c.chain === chain) && words.every((w) => c.text.includes(w)),
  )
  // "ton" is the network's own coin before Tronix: a symbol, name or network that starts with the word comes first.
  const first = words[0]
  if (!first) return found
  const starts = (c: Coin) =>
    [c.symbol, c.name, CHAINS[c.chain].name].some((t) => t.toLowerCase().startsWith(first)) ? 0 : 1
  return found
    .map((c, i) => ({ c, i }))
    .sort((a, b) => starts(a.c) - starts(b.c) || a.i - b.i)
    .map(({ c }) => c)
}
