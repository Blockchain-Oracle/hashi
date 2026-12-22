import type { OutsideCoin } from './assets'
import { CHAINS } from './chains'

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

/** Whether an exchange's deposit address is safe to receive this coin at, in one or two lines. */
export function payoutNote(coin: OutsideCoin, refund: boolean): { warn: boolean; text: string } {
  const network = CHAINS[coin.chain].name
  switch (payoutOf(coin)) {
    case 'memo':
      return {
        warn: true,
        text: 'Use a wallet you own. Exchanges on TON need a memo, and a swap can’t carry one.',
      }
    case 'contract':
      return {
        warn: true,
        text: `Use a wallet you own. Here ${coin.symbol} is paid out by a contract, and some exchanges don’t credit that.`,
      }
    case 'plain':
      return {
        warn: false,
        text: refund
          ? `Your exchange’s ${coin.symbol} deposit address on ${network} works, or any wallet. Exchanges skip amounts under their minimum deposit.`
          : `Any wallet, or your exchange’s ${coin.symbol} deposit address on ${network}.`,
      }
  }
}
