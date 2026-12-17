import type { BchAssetId, OutsideSymbol } from './assets'
import type { ChainId } from './chains'

/** Each coin's mark, under `public/tokens`. Each network's is `public/networks/<chain>.svg`. */
export const COIN_FILE: Record<OutsideSymbol | BchAssetId, string> = {
  USDC: 'usdc.svg',
  USDT: 'usdt.svg',
  USDG: 'usdg.png',
  ETH: 'eth.svg',
  BNB: 'bnb.svg',
  POL: 'pol.svg',
  AVAX: 'avax.svg',
  SOL: 'sol.svg',
  TRX: 'trx.svg',
  GRAM: 'gram.svg',
  BTC: 'btc.svg',
  PUSD: 'pusd.svg',
  MUSD: 'musd.png',
  BCH: 'bch.svg',
}

/** Coins that wear their network's own mark: a badge would only repeat it. */
export const SAME_MARK: Partial<Record<ChainId, OutsideSymbol | BchAssetId>> = {
  bch: 'BCH',
  ethereum: 'ETH',
  bsc: 'BNB',
  polygon: 'POL',
  avalanche: 'AVAX',
  solana: 'SOL',
  tron: 'TRX',
  bitcoin: 'BTC',
}
