/**
 * Which routes carry which pair, and what each asks of you: the same facts the app's engine uses
 * (apps/web/lib/constants/assets.ts, chains.ts, lib/engine/quote.ts, local-quote.ts), restated for the docs' route
 * explorer.
 */

export type ChainId =
  | "base"
  | "ethereum"
  | "solana"
  | "tron"
  | "bsc"
  | "arbitrum"
  | "ton"
  | "bitcoin"
  | "polygon"
  | "optimism"
  | "avalanche"
  | "robinhood"
export type CoinId = "USDC" | "USDT" | "USDG" | "ETH" | "SOL" | "BNB" | "POL" | "AVAX" | "TRX" | "GRAM" | "BTC"
export type BchToken = "PUSD" | "MUSD" | "BCH"
export type Direction = "in" | "out" | "local"
export type Carrier = "near" | "thorchain" | "cauldron"

interface Chain {
  id: ChainId
  name: string
  logo: string
  /** Whose wallet signs there; none yet on Tron, TON and Bitcoin, where you send by hand or give an address. */
  wallet?: "evm" | "solana"
  /** Each coin there, and whether THORChain has a pool for it. The network's own coin has no contract to allow. */
  coins: { id: CoinId; thorchain?: true; own?: true }[]
}

/** The networks in the app's order. */
export const CHAINS: Chain[] = [
  {
    id: "base",
    name: "Base",
    logo: "base",
    wallet: "evm",
    coins: [{ id: "USDC", thorchain: true }, { id: "ETH", thorchain: true, own: true }],
  },
  {
    id: "ethereum",
    name: "Ethereum",
    logo: "ethereum",
    wallet: "evm",
    coins: [{ id: "USDC", thorchain: true }, { id: "USDT", thorchain: true }, { id: "ETH", thorchain: true, own: true }],
  },
  {
    id: "solana",
    name: "Solana",
    logo: "solana",
    wallet: "solana",
    coins: [{ id: "USDC" }, { id: "USDT" }, { id: "SOL", thorchain: true, own: true }],
  },
  { id: "tron", name: "Tron", logo: "tron", coins: [{ id: "USDT", thorchain: true }, { id: "TRX", thorchain: true, own: true }] },
  {
    id: "bsc",
    name: "BNB Chain",
    logo: "bsc",
    wallet: "evm",
    coins: [{ id: "USDC", thorchain: true }, { id: "USDT", thorchain: true }, { id: "BNB", thorchain: true, own: true }],
  },
  { id: "arbitrum", name: "Arbitrum", logo: "arbitrum", wallet: "evm", coins: [{ id: "USDC" }, { id: "ETH", own: true }] },
  { id: "ton", name: "TON", logo: "ton", coins: [{ id: "USDT" }, { id: "GRAM", own: true }] },
  { id: "bitcoin", name: "Bitcoin", logo: "bitcoin", coins: [{ id: "BTC", thorchain: true, own: true }] },
  {
    id: "polygon",
    name: "Polygon",
    logo: "polygon",
    wallet: "evm",
    coins: [{ id: "USDC" }, { id: "USDT" }, { id: "POL", own: true }],
  },
  {
    id: "optimism",
    name: "Optimism",
    logo: "optimism",
    wallet: "evm",
    coins: [{ id: "USDC" }, { id: "USDT" }, { id: "ETH", own: true }],
  },
  {
    id: "avalanche",
    name: "Avalanche",
    logo: "avalanche",
    wallet: "evm",
    coins: [{ id: "USDC", thorchain: true }, { id: "USDT", thorchain: true }, { id: "AVAX", thorchain: true, own: true }],
  },
  { id: "robinhood", name: "Robinhood", logo: "robinhood", wallet: "evm", coins: [{ id: "USDG" }, { id: "ETH", own: true }] },
]

/** The file in public/logos for a coin. */
export const COIN_LOGO: Record<CoinId, string> = {
  USDC: "usdc",
  USDT: "usdt",
  USDG: "usdg.png",
  ETH: "eth",
  SOL: "sol",
  BNB: "bnb",
  POL: "pol",
  AVAX: "avax",
  TRX: "trx",
  GRAM: "gram",
  BTC: "btc",
}

export const BCH_TOKENS: { id: BchToken; name: string; logo: string }[] = [
  { id: "PUSD", name: "ParyonUSD", logo: "pusd.svg" },
  { id: "MUSD", name: "MoriaUSD", logo: "musd.png" },
  { id: "BCH", name: "Bitcoin Cash", logo: "bch" },
]

export const NAMES: Record<Carrier, string> = { near: "NEAR Intents", thorchain: "THORChain", cauldron: "Cauldron" }

export interface RouteFact {
  /** The legs, in the order the money meets them. */
  legs: Carrier[]
  /** What it asks of you: approvals in a wallet, or the coins sent by hand. */
  asks: { wallet?: string; count?: number; note?: string }[]
}

export interface Explained {
  routes: RouteFact[]
  /** Bridges that can't carry this pair, and why. */
  missing: { carrier: Carrier; why: string }[]
}

export function explain(direction: Direction, chainId: ChainId, coinId: CoinId, from: BchToken, to: BchToken): Explained {
  if (direction === "local") {
    if (from === to) return { routes: [], missing: [] }
    return { routes: [{ legs: ["cauldron"], asks: [{ wallet: "Bitcoin Cash wallet", count: 1 }] }], missing: [] }
  }
  const chain = CHAINS.find((c) => c.id === chainId)
  const coin = chain?.coins.find((c) => c.id === coinId)
  if (!chain || !coin) return { routes: [], missing: [] }
  const viaCauldron = (direction === "in" ? to : from) !== "BCH"

  const bridges: Carrier[] = ["near"]
  const missing: Explained["missing"] = []
  if (!coin.thorchain) missing.push({ carrier: "thorchain", why: `it has no ${coinId} pool on ${chain.name}` })
  // Paying in, THORChain reads its instructions from the payment itself, which Hashi writes on EVM networks only.
  else if (direction === "in" && chain.wallet !== "evm")
    missing.push({ carrier: "thorchain", why: `not from ${chain.name} yet` })
  else bridges.push("thorchain")

  const routes = bridges.map<RouteFact>((bridge) => {
    if (direction === "in") {
      // Into PUSD or MUSD the bridge pays the swap's own contract, which trades on Cauldron with no approval.
      const trade = viaCauldron ? "the Cauldron trade runs by itself" : undefined
      const legs: Carrier[] = viaCauldron ? [bridge, "cauldron"] : [bridge]
      if (!chain.wallet)
        return { legs, asks: [{ note: ["from any wallet or exchange", trade].filter(Boolean).join("; ") }] }
      // A token needs leave for THORChain's router first; a network's own coin goes in one.
      const allows = bridge === "thorchain" && !coin.own
      const note = [allows ? "allow, then deposit" : undefined, trade].filter(Boolean).join("; ")
      return { legs, asks: [{ wallet: `${chain.name} wallet`, count: allows ? 2 : 1, ...(note ? { note } : {}) }] }
    }
    // Selling PUSD or MUSD: through NEAR the sale pays the deposit address itself; THORChain needs its memo after.
    const saleIsDeposit = viaCauldron && bridge === "near"
    return {
      legs: viaCauldron ? ["cauldron", bridge] : [bridge],
      asks: [
        {
          wallet: "Bitcoin Cash wallet",
          count: viaCauldron && !saleIsDeposit ? 2 : 1,
          ...(saleIsDeposit ? { note: "the sale pays NEAR directly" } : viaCauldron ? { note: "sell, then send" } : {}),
        },
      ],
    }
  })
  return { routes, missing }
}

/** The same swap in the app, as a shareable link. */
export function swapQuery(direction: Direction, chain: ChainId, coin: CoinId, from: BchToken, to: BchToken) {
  const id = `${coin}.${chain}`
  if (direction === "in") return `from=${id}&to=${to}`
  if (direction === "out") return `from=${from}&to=${id}`
  return `from=${from}&to=${to}`
}
