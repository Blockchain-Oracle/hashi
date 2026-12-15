import { BCH_ASSETS, type BchAssetId, type OutsideCoin, type OutsideSymbol } from '@/lib/constants/assets'
import type { ChainId } from '@/lib/constants/chains'
import type { Pair } from './types'

/** One side of a swap, as the screens show it. */
export interface SideAsset {
  symbol: OutsideSymbol | BchAssetId
  decimals: number
  chain: ChainId
  /** Set when this side is a stablecoin on another chain. */
  coin?: OutsideCoin
}

function bchSide(id: BchAssetId): SideAsset {
  return { symbol: id, decimals: BCH_ASSETS[id].decimals, chain: 'bch' }
}

function stableSide(coin: OutsideCoin): SideAsset {
  return { symbol: coin.symbol, decimals: coin.decimals, chain: coin.chain, coin }
}

/** What the person pays and what they receive, for any pair: bridged either way, or both on Bitcoin Cash. */
export function pairSides(pair: Pair): { pay: SideAsset; receive: SideAsset } {
  switch (pair.direction) {
    case 'in':
      return { pay: stableSide(pair.coin), receive: bchSide(pair.bchAsset) }
    case 'out':
      return { pay: bchSide(pair.bchAsset), receive: stableSide(pair.coin) }
    case 'local':
      return { pay: bchSide(pair.from), receive: bchSide(pair.to) }
  }
}

/** PUSD, MUSD and the stablecoins are worth about a dollar each; BCH is not. */
export function isDollarLike(symbol: SideAsset['symbol']): boolean {
  return symbol !== 'BCH'
}
