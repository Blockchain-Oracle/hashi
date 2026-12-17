/**
 * The chains Hashi moves money between, and how each bridge provider names them.
 *
 * `nearBlockchain` is the `blockchain` field in NEAR Intents' token list (GET /v0/tokens);
 * `thorchainChain` is the chain prefix in THORChain's pool and inbound-address ids. Both were read live on 2026-11-16.
 * Which assets a provider supports on a chain lives in ./assets.ts; whether it is open right now is checked live.
 */

/** A wallet family: one wallet of each can be connected at once. Tron, TON and Bitcoin have no wallet connection yet. */
export type ChainKind = 'bch' | 'evm' | 'solana' | 'tron' | 'ton' | 'bitcoin'

/**
 * The families whose wallets connect to Hashi. On the others a person pays from any wallet or exchange by hand, and
 * is paid at an address they paste.
 */
export type WalletKind = 'evm' | 'solana'

export function connects(kind: ChainKind): kind is WalletKind {
  return kind === 'evm' || kind === 'solana'
}

export interface ChainInfo {
  id: string
  name: string
  kind: ChainKind
  /** EIP-155 chain id, for EVM chains. */
  evmChainId?: number
  /** The coin that pays this chain's network fees, by the symbol NEAR Intents prices it under. */
  nativeSymbol: string
  nearBlockchain: string
  thorchainChain: string | null
}

export const CHAINS = {
  bch: {
    id: 'bch',
    name: 'Bitcoin Cash',
    nativeSymbol: 'BCH',
    kind: 'bch',
    nearBlockchain: 'bch',
    thorchainChain: 'BCH',
  },
  base: {
    id: 'base',
    name: 'Base',
    nativeSymbol: 'ETH',
    kind: 'evm',
    evmChainId: 8453,
    nearBlockchain: 'base',
    thorchainChain: 'BASE',
  },
  ethereum: {
    id: 'ethereum',
    name: 'Ethereum',
    nativeSymbol: 'ETH',
    kind: 'evm',
    evmChainId: 1,
    nearBlockchain: 'eth',
    thorchainChain: 'ETH',
  },
  arbitrum: {
    id: 'arbitrum',
    name: 'Arbitrum',
    nativeSymbol: 'ETH',
    kind: 'evm',
    evmChainId: 42161,
    nearBlockchain: 'arb',
    thorchainChain: null,
  },
  optimism: {
    id: 'optimism',
    name: 'Optimism',
    nativeSymbol: 'ETH',
    kind: 'evm',
    evmChainId: 10,
    nearBlockchain: 'op',
    thorchainChain: null,
  },
  polygon: {
    id: 'polygon',
    name: 'Polygon',
    nativeSymbol: 'POL',
    kind: 'evm',
    evmChainId: 137,
    nearBlockchain: 'pol',
    thorchainChain: null,
  },
  avalanche: {
    id: 'avalanche',
    name: 'Avalanche',
    nativeSymbol: 'AVAX',
    kind: 'evm',
    evmChainId: 43114,
    nearBlockchain: 'avax',
    thorchainChain: 'AVAX',
  },
  bsc: {
    id: 'bsc',
    name: 'BNB Chain',
    nativeSymbol: 'BNB',
    kind: 'evm',
    evmChainId: 56,
    nearBlockchain: 'bsc',
    thorchainChain: 'BSC',
  },
  solana: {
    id: 'solana',
    name: 'Solana',
    nativeSymbol: 'SOL',
    kind: 'solana',
    nearBlockchain: 'sol',
    thorchainChain: 'SOL',
  },
  robinhood: {
    id: 'robinhood',
    name: 'Robinhood',
    nativeSymbol: 'ETH',
    kind: 'evm',
    evmChainId: 4663,
    nearBlockchain: 'hood',
    thorchainChain: null,
  },
  tron: {
    id: 'tron',
    name: 'Tron',
    nativeSymbol: 'TRX',
    kind: 'tron',
    nearBlockchain: 'tron',
    thorchainChain: 'TRON',
  },
  ton: {
    id: 'ton',
    name: 'TON',
    nativeSymbol: 'GRAM',
    kind: 'ton',
    nearBlockchain: 'ton',
    thorchainChain: null,
  },
  bitcoin: {
    id: 'bitcoin',
    name: 'Bitcoin',
    nativeSymbol: 'BTC',
    kind: 'bitcoin',
    nearBlockchain: 'btc',
    thorchainChain: 'BTC',
  },
} as const satisfies Record<string, ChainInfo>

export type ChainId = keyof typeof CHAINS

/** The chains a user brings coins from (or receives them on). Bitcoin Cash is always the other side. */
export const EXTERNAL_CHAIN_IDS = [
  'base',
  'ethereum',
  'solana',
  'tron',
  'bsc',
  'arbitrum',
  'ton',
  'bitcoin',
  'polygon',
  'optimism',
  'avalanche',
  'robinhood',
] as const satisfies readonly ChainId[]

export type ExternalChainId = (typeof EXTERNAL_CHAIN_IDS)[number]

/** Hashi runs on Bitcoin Cash mainnet only. */
export const BCH_ADDRESS_PREFIX = 'bitcoincash'

/**
 * Bitcoin Cash's block explorer for transaction links: Selene Wallet's, which names CashTokens (PUSD, MUSD), shows a
 * transaction still waiting for its block, and sends the page whole (checked 2026-11-21 against eight others;
 * explorer.bch.ninja redirects here).
 */
export const BCH_EXPLORER_TX_URL = 'https://explorer.selene.cash/tx/'
