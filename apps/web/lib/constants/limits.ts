/** Timings for live data. Quotes move with prices, so they refresh often; lists and halts change slowly. */

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

/** A quote counts as fresh this long, and every route refetches on this interval while the swap card is open. */
export const QUOTE_STALE_MS = 10 * SECOND
export const QUOTE_REFETCH_MS = 15 * SECOND

/** Wait this long after the last keystroke before asking for quotes. */
export const AMOUNT_DEBOUNCE_MS = 300

/** NEAR Intents' token list changes rarely. */
export const TOKEN_LIST_STALE_MS = HOUR

/** Coin prices (from the same list) and gas prices move faster: re-read them every minute and every 30 s. */
export const PRICE_STALE_MS = MINUTE
export const GAS_PRICE_STALE_MS = 30 * SECOND

/** Wallet balances are re-read on this interval while the swap card is open. */
export const BALANCE_REFETCH_MS = 30 * SECOND

/** THORChain halts (per chain and per pool) are re-read this often. */
export const PROVIDER_STATUS_STALE_MS = 30 * SECOND

/** A swap in progress polls its provider's status on this interval until it reaches an end state. */
export const STATUS_POLL_MS = 5 * SECOND

/** How often the tracker reads the Bitcoin Cash tip and the deposit's block while a bridge waits for blocks. */
export const CHAIN_READ_MS = 15 * SECOND
/** Status checks failing this long (three in a row) is said on the tracker, not left to look like a slow bridge. */
export const STATUS_TROUBLE_MS = 15 * SECOND

/** The router closes idle sockets after a few minutes; a cheap quote on this interval keeps ours open. */
export const ROUTER_KEEPALIVE_MS = 10 * SECOND

/** After a reload, a wallet that was connected is called "reconnecting" this long; after that the screen asks again. */
export const WALLET_RETURN_MS = 20 * SECOND

/** How long Hashi waits for the Bitcoin Cash wallet to answer a signature request before cancelling it there. */
export const WALLET_SIGN_TIMEOUT_MS = 5 * MINUTE

/** An ended swap's NEAR address is still asked about this long after it closes: a deposit can show up late. */
export const ENDED_WATCH_MS = HOUR
/** Past that, it is asked about once per visit this long: Hashi may have been closed when the deposit landed. */
export const ENDED_LOOK_BACK_MS = 30 * 24 * HOUR

/** The pauses before asking MetaMask again while it is still opening its Solana account (lib/solana/ask-wallet.ts). */
export const SOLANA_KEYRING_RETRY_MS = [2 * SECOND, 4 * SECOND]

/** A signed Tron payment is good this long: past it the network refuses it, which proves an unsent one never goes out. */
export const TRON_PAYMENT_LIFE_MS = 10 * MINUTE
/** Tron blocks are final about a minute after they are made; only then does "not there" mean never. */
export const TRON_FINAL_MS = 3 * MINUTE
/** How long Hashi waits to see a sent payment in a Tron block (one every 3 s) before it carries on. */
export const TRON_SEEN_MS = 24 * SECOND

/** A TON wallet has this long to approve (and send) a payment; the network refuses it later. */
export const TON_PAYMENT_LIFE_MS = 5 * MINUTE
/** After a wallet that sends by itself went silent, nothing new is asked until this long after its request ran out. */
export const ASKED_MARGIN_MS = MINUTE
/** A Bitcoin wallet that sends by itself sets no time limit, so Hashi waits this long before asking it again. */
export const BITCOIN_ASKED_MS = 10 * MINUTE
/**
 * An EVM or Solana wallet asked by a page that is gone: how long its swap only watches for the payment. A request can
 * outlive that (WalletConnect keeps one for 15 minutes), so the address is read again before the wallet is.
 */
export const EVM_SOLANA_ASKED_MS = 5 * MINUTE
/** A payment shows on its network's servers within this long: how soon after an ask its address can be trusted. */
export const ASKED_LOOK_MS = 20 * SECOND
/** How long Hashi looks for a payment its wallet says it sent, before it says it cannot tell. */
export const ASKED_SEEN_MS = MINUTE
/** How often a swap whose payment is not known to be out is checked again. */
export const ASKED_CHECK_MS = 10 * SECOND

/** Hashi's own slippage ("Auto") for coins coming in and for trades on Cauldron (100 = 1%). */
export const DEFAULT_SLIPPAGE_BPS = 100
/**
 * Auto when BCH leaves over a bridge. The bridge swaps only after Bitcoin Cash blocks (23 minutes in the middle of 29
 * cash-outs, 80 at worst), and the price moves meanwhile. Over 90 days of BCH prices (to 2026-12-31), a 45-minute wait
 * ended past 1% once in 19 times, and past 3% once in 280.
 */
export const BCH_OUT_SLIPPAGE_BPS = 300

/**
 * How long a NEAR deposit address waits before refunding. 1Click: the deadline "must exceed the time required for
 * the deposit transaction to be mined".
 */
export const NEAR_DEADLINE_MS = HOUR
/** The same for a Bitcoin deposit, whose block can take most of an hour. */
export const NEAR_BITCOIN_DEADLINE_MS = 4 * HOUR
/**
 * The same for BCH leaving. The slowest of the 29 cash-outs timed took 80 minutes. A swap whose price has gone waits
 * until this time and only then comes back, so a longer one keeps people waiting for nothing.
 */
export const NEAR_BCH_DEADLINE_MS = 2 * HOUR
/** Of that, what a signed BCH payment must still have ahead of it when it goes out. */
export const NEAR_BCH_TRAVEL_MS = 90 * MINUTE
/**
 * Out of Bitcoin Cash, a bridge's price older than this is asked for again before the wallet is, and looked at once
 * more before a signed payment goes out.
 */
export const FRESH_PRICE_MS = MINUTE
/** NEAR past its own estimate: how often Hashi asks whether the price still covers the least the swap may pay. */
export const PRICE_LOOK_MS = MINUTE

/**
 * Swap-on-arrival contract: when the BCH may go back to the person if the trade cannot happen (an hour after the
 * quote). The chain's median time runs about an hour behind the clock, so in practice the refund opens ~2 h in.
 */
export const ARRIVAL_REFUND_DELAY_MS = HOUR
/** While the BCH is on its way to the contract: how often Hashi looks for it and tries the trade. */
export const ARRIVAL_RETRY_MS = 8 * SECOND
/** While prices sit under the contract's floor: how often Hashi asks Cauldron again (gentler on the Router). */
export const ARRIVAL_PRICE_RETRY_MS = 30 * SECOND
/** How often the tracker re-reads what the swap contract holds (for "Send the BCH to my wallet"). */
export const ARRIVAL_COINS_REFRESH_MS = 15 * SECOND
/** The keeper must have run within this long for the server to accept a new swap contract (it runs every 10 min). */
export const KEEPER_STALE_MS = 30 * MINUTE
/** One keeper run stops starting new work after this long; what is left waits for the next run. */
export const SWEEP_BUDGET_MS = 45 * SECOND
/** Contracts the server keeps at most; past it, new swaps pay the wallet instead (a guard against junk). */
export const ARRIVAL_STORE_MAX = 5_000
/** Pool conflicts (another trade took a pool first) are rebuilt this many times before giving up for a while. */
export const ARRIVAL_CONFLICT_RETRIES = 3

/**
 * A swap whose first step is a Cauldron trade (on Bitcoin Cash, or selling PUSD or MUSD) has no bridge deadline: it
 * is priced again when built. Left unstarted this long, it ends as expired, like a bridge quote that ran out.
 */
export const CAULDRON_QUOTE_TTL_MS = HOUR

/** Bitcoin Cash targets one block every 10 minutes. */
export const BCH_BLOCK_SECONDS = 600
/**
 * What THORChain's own estimate leaves out: its nodes signing and sending the payout together, once the swap is made.
 * Median 30 s over the swaps into Bitcoin Cash timed on 2026-12-16 (18 to 36 s).
 */
export const THORCHAIN_PAYOUT_SECONDS = 30

/**
 * Blocks NEAR Intents waits for before it takes a Bitcoin Cash deposit. Measured on a live sale (2026-11-18): still
 * PENDING_DEPOSIT 17 minutes into the first confirmation, PROCESSING 10 minutes after the second, USDC on Base 6
 * minutes later. NEAR does not publish the number.
 */
export const NEAR_BCH_CONFIRMATIONS = 2

/** Seeing the bridged BCH, building the Cauldron trade and broadcasting it (the wallet's own approval aside). */
export const CAULDRON_LEG_SECONDS = 15
