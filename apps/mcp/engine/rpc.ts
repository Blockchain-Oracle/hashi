// Public RPCs for the EVM networks Hashi takes coins from, read on the server: the gas price for a route's network
// fee, and a deposit's receipt when one must be checked against its swap.

import { createPublicClient, http, type PublicClient } from 'viem'
import { arbitrum, avalanche, base, bsc, mainnet, optimism, polygon, robinhood } from 'viem/chains'

const CHAINS = {
  1: mainnet,
  8453: base,
  42161: arbitrum,
  10: optimism,
  137: polygon,
  43114: avalanche,
  56: bsc,
  4663: robinhood,
}

export const RPC: Record<number, string> = {
  1: 'https://ethereum-rpc.publicnode.com',
  8453: 'https://mainnet.base.org',
  42161: 'https://arb1.arbitrum.io/rpc',
  10: 'https://mainnet.optimism.io',
  137: 'https://polygon-bor-rpc.publicnode.com',
  43114: 'https://api.avax.network/ext/bc/C/rpc',
  56: 'https://bsc-dataseed.bnbchain.org',
  4663: 'https://rpc.mainnet.chain.robinhood.com',
}

const clients = new Map<number, PublicClient>()

export function chainClient(chainId: number): PublicClient {
  const chain = CHAINS[chainId as keyof typeof CHAINS]
  const url = RPC[chainId]
  if (!chain || !url) throw new Error('Not a chain Hashi pays from')
  let client = clients.get(chainId)
  if (!client) {
    client = createPublicClient({ chain, transport: http(url, { timeout: 8_000 }) }) as PublicClient
    clients.set(chainId, client)
  }
  return client
}

/** The chain's gas price, or nothing if its RPC doesn't answer quickly (the fee line is then left out). */
export async function gasPrice(chainId: number): Promise<bigint | undefined> {
  try {
    return await chainClient(chainId).getGasPrice()
  } catch {
    return undefined
  }
}
