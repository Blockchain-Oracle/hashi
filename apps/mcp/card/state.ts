// Everything the card holds, and the questions every view asks of it. Views only read this; actions change it and
// then call render().
//
// A swap goes one of two ways, as on hashi.cash: into Bitcoin Cash (a stablecoin pays; BCH, PUSD or MUSD lands in a
// Bitcoin Cash wallet) or out of it (the Bitcoin Cash wallet pays; a stablecoin lands at an address on its chain).

import type { Address } from 'viem'
import type { CardQuote, CardRoute, SwapView } from './types'

/**
 * main → the approval, one question per screen: dest (where it lands) → paste | connect-bch | connect-evm, then how
 * it's paid (payby → connect-evm | refund, or connect-bch out of Bitcoin Cash), then review. After Start: send (the
 * deposit) or track (the steps).
 */
export type View =
  | 'main'
  | 'pay'
  | 'receive'
  | 'dest'
  | 'paste'
  | 'connect-bch'
  | 'payby'
  | 'connect-evm'
  | 'refund'
  | 'review'
  | 'send'
  | 'track'
/** What the person's wallet is being asked right now (shown on the tracker). */
export type Busy = '' | 'starting' | 'switch' | 'wallet' | 'approve' | 'deposit' | 'sign' | 'relay' | 'report'

/** The swap being priced: the pair, the amount, the quote and the chosen route. */
export const state = {
  /** What pays: a stablecoin as SYMBOL.chain, or BCH, PUSD or MUSD. */
  from: 'USDC.ethereum',
  /** What lands: the other kind. */
  to: 'MUSD',
  amount: '50',
  quote: null as CardQuote | null,
  selected: null as CardRoute['provider'] | null,
  loading: true,
  updating: false,
  view: 'main' as View,
  /** The token picker's search and chain filter. */
  pickQuery: '',
  pickChain: '',
}

/** The approval: where it lands, how it's paid, the wallets, and what the wallet is doing. */
export const flow = {
  /** Into Bitcoin Cash, where it lands: from a paired Bitcoin Cash wallet (with its token address), or typed. */
  dest: null as null | { address: string; token?: string; wallet?: string },
  destMode: 'wallet' as 'wallet' | 'paste',
  pasted: '',
  /** Out of Bitcoin Cash, where the stablecoin lands: the connected wallet, or an address typed (an exchange's). */
  payoutMode: 'wallet' as 'wallet' | 'paste',
  payoutPasted: '',
  /** The Bitcoin Cash wallet paired in this card: it pays a swap out of Bitcoin Cash. */
  bchSession: null as null | { id: string; wallet: string; address: string },
  bchPairing: null as null | { id: string; qrUri: string; uri: string },
  payBy: 'wallet' as 'wallet' | 'send',
  gasless: false,
  refund: '',
  evm: null as null | { address: Address; chainId: number; name: string },
  evmQr: null as null | string,
  evmPairing: false,
  busy: '' as Busy,
  error: '',
  copied: '',
  /** Cancel was tapped once: the card asks to be sure. */
  confirmCancel: false,
  /** The wallet may have paid an ask whose answer never came: it isn't asked again until the person says so. */
  maybeSent: false,
  /** What the paying wallets hold, in base units by asset key, and whose it is (an address, a pairing). */
  evmBalances: { owner: '', values: {} as Record<string, string> },
  bchBalances: { owner: '', values: {} as Record<string, string> },
}

/** The swap once started (or opened by id), and the last one started here, offered again on the main view. */
export const session = {
  swap: null as SwapView | null,
  /** The key the server gave when this card started the swap: without it, the card can only watch. */
  key: null as string | null,
  /** hashi_swap_status asked for a swap this server doesn't have. */
  missing: false,
  /** The id hashi_swap_status opened the card on, kept until the swap is read. */
  lookupId: null as string | null,
  resumable: null as SwapView | null,
}

// ── the two sides ────────────────────────────────────────────────────────────────────────────────────────────────
export const BCH_KEYS = ['BCH', 'PUSD', 'MUSD'] as const
export const isBchKey = (key: string) => (BCH_KEYS as readonly string[]).includes(key)

/** An asset key as its symbol and chain: `USDC.base` → USDC on base; `MUSD` → MUSD on bch. */
export function assetOf(key: string) {
  if (isBchKey(key)) return { symbol: key, chain: 'bch', kind: 'bch' as const }
  const [symbol = 'USDC', chain = 'ethereum'] = key.split('.')
  return { symbol, chain, kind: 'stable' as const }
}

/** Into Bitcoin Cash (a stablecoin pays) or out of it (BCH, PUSD or MUSD pays). */
export const direction = (): 'in' | 'out' => (isBchKey(state.from) ? 'out' : 'in')
/** The stablecoin side, whichever way the swap goes. */
export const stableAsset = () => assetOf(direction() === 'in' ? state.from : state.to)
/** The Bitcoin Cash side: BCH, PUSD or MUSD. */
export const bchKey = () => (direction() === 'in' ? state.to : state.from)
/** Which kind of address the stablecoin side takes. */
export const stableKind = () => (stableAsset().chain === 'solana' ? 'solana' : 'evm')

export const selectedRoute = () =>
  state.quote?.routes.find((r) => r.provider === state.selected) ?? state.quote?.routes[0] ?? null

/**
 * Into Bitcoin Cash, the two ways to pay, as the route and chain allow: Solana is sent yourself here; THORChain takes
 * a wallet. Out of it, the Bitcoin Cash wallet always pays (as on hashi.cash).
 */
export function payByNow(): 'wallet' | 'send' {
  if (direction() === 'out') return 'wallet'
  if (stableKind() === 'solana') return 'send'
  if (selectedRoute()?.provider === 'thorchain') return 'wallet'
  return flow.payBy
}

export const gaslessOffered = () =>
  Boolean(state.quote?.gasless) && selectedRoute()?.provider === 'near' && payByNow() === 'wallet'

/** Paused: swaps into PUSD or MUSD need hashi.cash's swap-contract keeper, which isn't running. */
export const tokensPaused = () => direction() === 'in' && state.to !== 'BCH' && !state.quote?.contracts

/**
 * Where it lands, in the form that receives it. Into Bitcoin Cash: a token-aware address for PUSD and MUSD. Out of
 * it: the stablecoin address (the connected wallet, or one typed).
 */
export function destinationAddress() {
  if (direction() === 'out')
    return flow.payoutMode === 'paste' ? flow.payoutPasted.trim() : (flow.evm?.address ?? '')
  if (flow.destMode === 'paste') return flow.pasted.trim()
  if (!flow.dest) return ''
  return state.to === 'BCH' ? flow.dest.address : (flow.dest.token ?? flow.dest.address)
}

/** Shortest real addresses: legacy Bitcoin Cash (34), Solana (32). The server checks them properly. */
const MIN_BCH_ADDRESS = 34
const MIN_STABLE_ADDRESS = 32

export const pastedReady = () => flow.pasted.trim().length >= MIN_BCH_ADDRESS
export const payoutReady = () => flow.payoutPasted.trim().length >= MIN_STABLE_ADDRESS
export const refundReady = () => flow.refund.trim().length >= MIN_STABLE_ADDRESS

/** Where it lands is known: a wallet, or a typed address. */
export function hasDestination() {
  if (direction() === 'out') return flow.payoutMode === 'paste' ? payoutReady() : Boolean(flow.evm)
  return flow.destMode === 'paste' ? pastedReady() : Boolean(flow.dest)
}
/** What pays is known: a connected wallet, or a refund address for sending it yourself. */
export function hasPayer() {
  if (direction() === 'out') return Boolean(flow.bchSession)
  return payByNow() === 'wallet' ? Boolean(flow.evm) : refundReady()
}

export const reviewReady = () => !tokensPaused() && hasDestination() && hasPayer() && !flow.busy

/** Where each screen's back arrow goes. */
export function backFrom(view: View): View {
  const out = direction() === 'out'
  const solana = stableKind() === 'solana'
  switch (view) {
    case 'connect-bch':
      return session.swap ? 'track' : 'dest'
    case 'paste':
    case 'payby':
      return 'dest'
    case 'refund':
      return solana ? 'dest' : 'payby'
    case 'connect-evm':
      return session.swap ? 'track' : out ? 'dest' : 'payby'
    case 'review':
      return out ? 'dest' : solana ? 'refund' : 'payby'
    default:
      return 'main'
  }
}
