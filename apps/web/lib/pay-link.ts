import { formatUnits } from 'viem'
import type { OutsideCoin } from '@/lib/constants/assets'
import { CHAINS } from '@/lib/constants/chains'

/**
 * A payment request a phone wallet opens with everything filled in: the coin, its network, the amount and where it
 * goes. EVM chains use EIP-681 (`ethereum:<token>@<chain id>/transfer?address=<to>&uint256=<base units>`, or
 * `ethereum:<to>@<chain id>?value=<wei>` for the chain's own coin), so a wallet that reads it cannot pick the wrong
 * network or coin; Solana uses a Solana Pay transfer request, Bitcoin BIP 21, TON its `ton://transfer` link. A plain
 * address is the fallback for a chain with none of these (Tron).
 */
export function paymentLink(coin: OutsideCoin, to: string, amount: bigint): string {
  const chain = CHAINS[coin.chain]
  const shown = formatUnits(amount, coin.decimals)
  switch (chain.kind) {
    case 'evm':
      return coin.address
        ? `ethereum:${coin.address}@${chain.evmChainId}/transfer?address=${to}&uint256=${amount}`
        : `ethereum:${to}@${chain.evmChainId}?value=${amount}`
    case 'solana':
      return `solana:${to}?amount=${shown}${coin.address ? `&spl-token=${coin.address}` : ''}`
    case 'bitcoin':
      return `bitcoin:${to}?amount=${shown}`
    case 'ton':
      return `ton://transfer/${to}?amount=${amount}${coin.address ? `&jetton=${coin.address}` : ''}`
    default:
      return to
  }
}
