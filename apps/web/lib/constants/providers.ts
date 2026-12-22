/**
 * Where Hashi talks to each provider. Every endpoint answers the browser directly (NEAR Intents and THORChain send
 * `access-control-allow-origin: *`; the router and Electrum are WebSockets), so there is no proxy of our own.
 */

/** NEAR Intents 1Click API: tokens, quotes, deposit status. https://docs.near-intents.org */
export const NEAR_ONE_CLICK_URL = 'https://1click.chaindefuser.com'

/** THORChain node API through Liquify's public gateway: quotes, pools, inbound addresses, halts, tx stages. */
export const THORCHAIN_API_URL = 'https://gateway.liquify.com/chain/thorchain_api/thorchain'

/** Cauldron Router (JSON-RPC over WebSocket): `route.quote`, `tx.build`, `tx.subscribe`. https://docs.riftenlabs.com */
export const CAULDRON_ROUTER_URL = 'wss://router.riften.net/v1/route'

/** Cauldron's pool indexer: live pools and liquidity per token. */
export const CAULDRON_INDEXER_URL = 'https://indexer.riften.net'

/**
 * Fulcrum servers that answered over secure WebSocket on 2026-11-16. Hashi reads balances and UTXOs here, follows
 * addresses, and broadcasts BCH transactions (Cauldron's own broadcast endpoint failed TLS that day).
 */
export const ELECTRUM_SERVERS = [
  'bch.imaginary.cash',
  'electrum.imaginary.cash',
  'cashnode.bch.ninja',
  'fulcrum.greyh.at',
  'bch.loping.net',
] as const

export const ELECTRUM_WSS_PORT = 50004

/**
 * Reown's blockchain API: the JSON-RPC endpoint AppKit itself uses, keyed by the same project id. Hashi reads Solana
 * balances and rent through it (checked live on 2026-11-16: `getTokenAccountsByOwner`, `getBalance`).
 */
export const REOWN_RPC_URL = 'https://rpc.walletconnect.org/v1/'
/** BNB Chain's own node: it keeps receipts that Reown's forgets after about a day. */
export const BNB_RPC_URL = 'https://bsc-dataseed.bnbchain.org'

/**
 * Tron full nodes, asked in this order (both answered a browser on 2026-12-22). TronGrid slows down a busy address
 * (HTTP 429), so it comes second. api.tronstack.io also answered, but shuts down on 2026-12-31.
 */
export const TRON_NODES = ['https://tron-rpc.publicnode.com', 'https://api.trongrid.io'] as const

/** TON reads: balances, and whether a deposit address was paid. No key needed; each answers a browser. */
export const TONAPI_URL = 'https://tonapi.io/v2'
export const TONCENTER_URL = 'https://toncenter.com/api/v3'

/** Bitcoin reads and sends (the same API at both), asked in this order. */
export const BITCOIN_APIS = ['https://mempool.space/api', 'https://blockstream.info/api'] as const
/** Bitcoin's fee rates right now, in sats per virtual byte. */
export const BITCOIN_FEES_URL = 'https://mempool.space/api/v1/fees/recommended'

/** Solana mainnet, as a CAIP-2 chain id. */
export const SOLANA_MAINNET_CAIP2 = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'
