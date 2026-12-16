import type { OutsideCoin } from './assets'

/**
 * How a coin reaches an address on its network, which decides whether an exchange sees it arrive.
 *
 * Read from the chains on 2026-12-15, four recent NEAR Intents payouts per coin. ETH on Ethereum, Base, Arbitrum and
 * Robinhood, TRX, Tron USDT and BTC go straight to the address, like any withdrawal. BNB, POL, AVAX and Optimism's ETH
 * are handed over by a contract, as everything on Solana is, and THORChain pays a network's own coin through its
 * router: an exchange that only reads plain transfers misses those. On TON an exchange tells its customers apart by a
 * memo, and a swap's payout carries none.
 */
export type Payout = 'plain' | 'contract' | 'memo'

const OWN_COIN_PLAIN: ReadonlySet<string> = new Set(['arbitrum', 'robinhood', 'tron', 'bitcoin'])

export function payoutOf(coin: Pick<OutsideCoin, 'chain' | 'address'>): Payout {
  if (coin.chain === 'ton') return 'memo'
  if (coin.chain === 'solana') return 'contract'
  return coin.address === null && !OWN_COIN_PLAIN.has(coin.chain) ? 'contract' : 'plain'
}
