/**
 * Network fees a person pays on top of what the providers quote. Gas per stablecoin lives on its row in ./assets.ts;
 * gas prices, rent and coin prices are read live.
 */

/**
 * THORChain router `depositWithExpiry` (selector 0x44bc937b) with an ERC-20: four real Ethereum deposits used
 * 66,033–70,797 gas (Midgard swaps of ETH.USDC, receipts read 2026-11-16). The highest, rounded up.
 */
export const THORCHAIN_DEPOSIT_GAS = 71_000n

/** The same call carrying the network's own coin: 39,215 (Base, Avalanche) to 46,055 (BNB Chain), estimated 2026-12-15. */
export const THORCHAIN_NATIVE_DEPOSIT_GAS = 47_000n

/**
 * Max on a network's own coin keeps back this many times its sending fee: a wallet sets its fee limit at about twice
 * the current price and refuses a send that could not cover it.
 */
export const NATIVE_FEE_HEADROOM = 3n

/** An account with no token data: its rent-exempt minimum is what a Solana wallet must keep (or hold nothing at all). */
export const SOLANA_WALLET_BYTES = 0

/** Room for the priority fee a Solana wallet adds by itself, in lamports. */
export const SOLANA_PRIORITY_LAMPORTS = 100_000n

/** Solana charges 5,000 lamports per signature; a token transfer has one. */
export const SOLANA_SIGNATURE_LAMPORTS = 5_000n

/**
 * A fresh deposit address has no token account yet, so the sender creates one and funds its rent. An SPL token
 * account is 165 bytes; its rent-exempt minimum is read live (`getMinimumBalanceForRentExemption`).
 */
export const SPL_TOKEN_ACCOUNT_BYTES = 165

/** A plain Bitcoin Cash send (one or two inputs, two outputs) at 1 sat/byte, with headroom. */
export const BCH_SEND_FEE_SATS = 300n

/**
 * Sats a swap-on-arrival trade keeps out of the pools for its longer unlock: the contract's unlock is ~290 bytes, the
 * Router's fee estimate counts a ~100-byte wallet signature, and the network wants 1 sat per byte. What is not needed
 * comes back to the person as BCH change (or, when that would be dust, goes to the miner).
 */
export const ARRIVAL_RESERVE_SATS = 300n

/**
 * Smallest coin at a swap contract that Hashi trades or sends back: a one-input refund costs ~310 sats and must leave
 * at least 546 (the dust limit). Smaller coins (dust from strangers) are left alone.
 */
export const ARRIVAL_MIN_COIN_SATS = 1_000n
