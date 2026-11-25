// The coins, chains and wallets the card names and draws, with hashi.cash's own words for them.

export const CHAIN_NAMES: Record<string, string> = {
  base: 'Base',
  ethereum: 'Ethereum',
  arbitrum: 'Arbitrum',
  optimism: 'Optimism',
  polygon: 'Polygon',
  avalanche: 'Avalanche',
  bsc: 'BNB Chain',
  solana: 'Solana',
}

export const CHAIN_LOGO: Record<string, string> = {
  base: 'base.svg',
  ethereum: 'ethereum.svg',
  arbitrum: 'arbitrum.svg',
  optimism: 'optimism.svg',
  polygon: 'polygon.svg',
  avalanche: 'avalanche.svg',
  bsc: 'bsc.svg',
  solana: 'solana.svg',
  bch: 'bitcoincash.svg',
}

export const ASSET_LOGO: Record<string, string> = {
  USDC: 'usdc.svg',
  USDT: 'usdt.svg',
  BCH: 'bch.svg',
  PUSD: 'pusd.svg',
  MUSD: 'musd.png',
}

/** token-picker.tsx STABLE_NAME, and the Bitcoin Cash tokens' own names. */
export const ASSET_NAME: Record<string, string> = {
  USDC: 'USD Coin',
  USDT: 'Tether USD',
  MUSD: 'MoriaUSD',
  PUSD: 'ParyonUSD',
  BCH: 'The Bitcoin Cash coin',
}

/** token-picker.tsx ITEMS: every stablecoin Hashi takes, then what it delivers on Bitcoin Cash. Both sides list all. */
export const ASSETS = [
  'USDC.base',
  'USDC.ethereum',
  'USDT.ethereum',
  'USDC.arbitrum',
  'USDC.optimism',
  'USDT.optimism',
  'USDC.polygon',
  'USDT.polygon',
  'USDC.avalanche',
  'USDT.avalanche',
  'USDC.bsc',
  'USDT.bsc',
  'USDC.solana',
  'USDT.solana',
  'BCH',
  'PUSD',
  'MUSD',
]

/** token-picker.tsx FILTERS: Bitcoin Cash first, then the chains the stablecoins live on. */
export const CHAIN_FILTERS = [
  'bch',
  'base',
  'ethereum',
  'arbitrum',
  'optimism',
  'polygon',
  'avalanche',
  'bsc',
  'solana',
]

/** token-picker.tsx QUICK_PICKS: the pairs people start from most. */
export const QUICK_PICKS = ['USDC.base', 'USDC.ethereum', 'USDT.ethereum', 'BCH', 'MUSD']

/** bch-connect-dialog.tsx WALLETS */
export const BCH_WALLETS = [
  { name: 'Selene', icon: 'selene.png', where: 'iPhone, Android' },
  { name: 'Paytaca', icon: 'paytaca.png', where: 'Phones, browser' },
  { name: 'Cashonize', icon: 'cashonize.png', where: 'Web, desktop' },
  { name: 'Electron Cash', icon: 'electron-cash.png', where: 'Desktop plugin' },
]

export const chainName = (chain: string) => (chain === 'bch' ? 'Bitcoin Cash' : (CHAIN_NAMES[chain] ?? chain))

/** An asset's line under its symbol: "USD Coin · Base", "MoriaUSD · Bitcoin Cash", "The Bitcoin Cash coin". */
export function assetLine(symbol: string, chain: string) {
  if (symbol === 'BCH') return ASSET_NAME.BCH ?? ''
  return `${ASSET_NAME[symbol] ?? symbol} · ${chainName(chain)}`
}

/**
 * asset-panel.tsx's caption under an amount: "on Base", "on Bitcoin Cash", "MoriaUSD on Bitcoin Cash". The token's
 * full name is its own part, which a narrow chat leaves out (the pill beside it already names the token).
 */
export function assetCaption(symbol: string, chain: string) {
  const name = chain === 'bch' && symbol !== 'BCH' ? (ASSET_NAME[symbol] ?? '') : ''
  return { name, where: `on ${chainName(chain)}` }
}
