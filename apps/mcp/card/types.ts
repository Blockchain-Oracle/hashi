// The shapes the server sends the card: a quote (engine/quotes.ts) and a swap's public view (engine/swaps.ts).

import type { LiveProgress } from '../../web/features/activity/progress'

export type ProviderId = 'near' | 'thorchain'

export interface CardRoute {
  provider: ProviderId
  name: string
  via: string | null
  amountOut: string
  unit: string
  eta: string
  fees: string | null
  approvals: string
  usdIn: string | null
  usdOut: string | null
  best: boolean
  fastest: boolean
  atLeast: string
  atLeastBase: string
  rate: string
  feeLines: { id: 'bridge' | 'cauldron' | 'network'; usd: string; paidByHashi?: true }[]
  feeTotal: string | null
  feeTotalGasless: string | null
  networkUsd: number | null
  /** The deposit's gas in wei; a server from before it sent none. */
  gasWei?: string | null
}

export interface CardQuote {
  from: string
  to: string
  amount: string
  /** Into Bitcoin Cash (a coin on another network pays), or out of it (BCH, PUSD or MUSD pays). */
  direction: 'in' | 'out'
  pay: { symbol: string; chain: string; chainName: string; caption: string }
  receive: { symbol: string; chain: string; chainName: string; caption: string }
  routes: CardRoute[]
  unavailable: {
    provider: ProviderId
    name: string
    reason: string
    label: string
    message: string
    /** Too small for it: the least it takes, as typed into the amount. */
    minimum?: string
  }[]
  /** One-approval PUSD and MUSD are open (hashi.cash's swap-contract keeper is running). */
  contracts: boolean
  /** Pay no gas is offered (USDC on Base through NEAR Intents, while the relayer is funded). */
  gasless: boolean
  /** Gas on us: Hashi pays the Bitcoin Cash network fee of what the paired wallet signs (out of Bitcoin Cash). */
  bchGasPaid?: boolean
  /** Live dollar prices of every coin (the coin list values what the wallets hold). */
  prices?: Record<string, number>
}

/** step-timeline.tsx TimelineStep, with the instant behind a time label so the card shows it in local time. */
export interface Step {
  id: string
  title: string
  detail?: string
  chain?: string
  state: 'done' | 'active' | 'pending' | 'failed'
  at?: string
  atIso?: string
  href?: string
}

/** A swap as the card may see it: amounts, addresses, steps and links, never a key. */
export interface SwapView {
  id: string
  status: string
  done: boolean
  stopped: boolean
  /** Cancelled by the person before any deposit. */
  cancelled?: boolean
  /** Into PUSD or MUSD: Cauldron stayed under the floor, so the swap contract sent the BCH back. */
  returned?: boolean
  provider: ProviderId
  direction: 'in' | 'out'
  from: string
  to: string
  /** What arrives: its symbol, chain and decimals. */
  receive: { symbol: string; chain: string; chainName: string; decimals: number }
  payBy: 'wallet' | 'send' | 'gasless'
  /** Out of Bitcoin Cash: what the paired wallet is being asked now. */
  wallet:
    | null
    | { state: 'asking' }
    | { state: 'failed'; message: string }
    | { state: 'moved'; message: string; stage: 'sale' | 'bridge' | 'cauldron'; floor: string }
  pay: {
    symbol: string
    chain: string
    chainName: string
    evmChainId?: number
    /** The coin's contract; null for the network's own coin. */
    token: string | null
    decimals: number
    amountBase: string
    amount: string
    atLeast?: string
  }
  deposit?: {
    address: string
    deadline?: number
    link?: string
    thor?: { router: string; vault: string; memo: string; expiry: string }
  }
  quoted?: { amountOut?: string; atLeast?: string; etaSeconds: number; feesUsd?: number }
  received?: string
  addresses: { stableSide?: string; bchPlain: string; bchToken: string }
  links: {
    deposit?: string
    bridge?: string
    bch?: string
    trade?: string
    returned?: string
    /** The swap on Hashi's own explorer (NEAR Intents routes, once deposited). */
    explorer?: string
    site: string
  }
  steps: Step[]
  note?: string
  /** While a bridge carries it: hashi.cash's liveProgress (who has it, the countdown or blocks, the refund time). */
  progress?: LiveProgress
}
