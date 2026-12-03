// Everything the card holds, and the questions every view asks of it. Views only read this; actions change it and
// then call render().
//
// A swap goes one of two ways, as on hashi.cash: into Bitcoin Cash (a stablecoin pays; BCH, PUSD or MUSD lands in a
// Bitcoin Cash wallet) or out of it (the Bitcoin Cash wallet pays; a stablecoin lands at an address on its chain).

import type { Address } from 'viem'
import type { CardQuote, CardRoute, SwapView } from './types'

/**
 * main is hashi.cash's swap card: both sides, the routes, how it's paid (or where it goes), and one button that names
 * what's missing until it's Review swap. A wallet's code (connect-bch, connect-evm) opens from there like hashi.cash's
 * connect dialog and comes back once it connects; settings holds Send to another address. After Start: send (the
 * deposit) or track (the steps).
 */
export type View =
  | 'main'
  | 'pay'
  | 'receive'
  | 'settings'
  | 'connect-bch'
  | 'connect-evm'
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

/**
 * The swap's addresses and wallets (use-swap.ts): only a wallet connected in this card or an address typed in it, never
 * one remembered from an earlier swap.
 */
export const flow = {
  /** The Bitcoin Cash wallet paired in this card: its address, and its token address for PUSD and MUSD. */
  dest: null as null | { address: string; token?: string; wallet?: string },
  /** Into plain BCH, settings' Send to another address (hashi.cash's recipient): it lands there, not in the wallet. */
  pasted: '',
  /** Out of Bitcoin Cash, pay-by.tsx's "Where the USDC goes": the connected wallet, or an address typed. */
  payoutMode: 'wallet' as 'wallet' | 'paste',
  payoutPasted: '',
  /** The Bitcoin Cash wallet paired in this card: it pays a swap out of Bitcoin Cash. */
  bchSession: null as null | { id: string; wallet: string; address: string },
  bchPairing: null as null | { id: string; qrUri: string; uri: string },
  payBy: 'wallet' as 'wallet' | 'send',
  // Pay no gas starts off: a signed USDC authorisation to a fresh deposit address reads as a drainer to wallet
  // scanners (Blockaid in MetaMask), while a plain send passes.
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
 * Into Bitcoin Cash, pay-by.tsx's two ways to pay, as the route and chain allow: Solana is sent yourself here (the card
 * connects no Solana wallet); THORChain takes a wallet. Out of it, the Bitcoin Cash wallet always pays.
 */
export function payByNow(): 'wallet' | 'send' {
  if (direction() === 'out') return 'wallet'
  if (stableKind() === 'solana') return 'send'
  if (selectedRoute()?.provider === 'thorchain') return 'wallet'
  return flow.payBy
}

export const gaslessOffered = () =>
  Boolean(state.quote?.gasless) && selectedRoute()?.provider === 'near' && payByNow() === 'wallet'

/**
 * The paying wallet holds less of the chain's coin than the deposit's gas (use-swap.ts's needsGasless): Pay no gas
 * stays on and locked, so the swap never asks for a send the wallet can't pay for. Unknown balances never force it.
 */
export function needsGasless(): boolean {
  if (!gaslessOffered()) return false
  const gasWei = selectedRoute()?.gasWei
  const owner = flow.evm?.address
  const held =
    owner && flow.evmBalances.owner === owner
      ? flow.evmBalances.values[`gas.${assetOf(state.from).chain}`]
      : undefined
  return gasWei != null && held !== undefined && BigInt(held) < BigInt(gasWei)
}

/** Pay no gas is on: switched on, or locked on by a wallet with no gas. */
export const payNoGas = () => gaslessOffered() && (flow.gasless || needsGasless())

/** Paused: swaps into PUSD or MUSD need hashi.cash's swap-contract keeper, which isn't running. */
export const tokensPaused = () => direction() === 'in' && state.to !== 'BCH' && !state.quote?.contracts

/** Out of Bitcoin Cash, where the stablecoin goes: a wallet connected here, or an address typed (always on Solana). */
export const receiveByNow = (): 'wallet' | 'paste' => (stableKind() === 'solana' ? 'paste' : flow.payoutMode)

/** Into plain BCH, the address typed in settings, when there is one (PUSD and MUSD land in the wallet that trades). */
export const customBch = () => (direction() === 'in' && state.to === 'BCH' ? flow.pasted.trim() : '')

/**
 * Where it lands, in the form that receives it. Into Bitcoin Cash: the address typed in settings, else the paired
 * wallet (its token-aware address for PUSD and MUSD). Out of it: the address typed, else the connected wallet.
 */
export function destinationAddress() {
  if (direction() === 'out')
    return receiveByNow() === 'paste' ? flow.payoutPasted.trim() : (flow.evm?.address ?? '')
  if (customBch()) return customBch()
  if (!flow.dest) return ''
  return state.to === 'BCH' ? flow.dest.address : (flow.dest.token ?? flow.dest.address)
}

/** Shortest real addresses: legacy Bitcoin Cash (34), Solana (32). The server checks them properly. */
const MIN_BCH_ADDRESS = 34
const MIN_STABLE_ADDRESS = 32

export const pastedReady = () => flow.pasted.trim().length >= MIN_BCH_ADDRESS
export const payoutReady = () => flow.payoutPasted.trim().length >= MIN_STABLE_ADDRESS
/** Sent yourself, where a refund goes: the address typed, else the connected wallet's (pay-by.tsx's default). */
export const refundAddress = () => flow.refund.trim() || flow.evm?.address || ''
export const refundReady = () => refundAddress().length >= MIN_STABLE_ADDRESS

/** Where it lands is known: a wallet, or a typed address. */
export function hasDestination() {
  if (direction() === 'out') return receiveByNow() === 'paste' ? payoutReady() : Boolean(flow.evm)
  return customBch() ? pastedReady() : Boolean(flow.dest)
}
/** What pays is known: a connected wallet, or a refund address for sending it yourself. */
export function hasPayer() {
  if (direction() === 'out') return Boolean(flow.bchSession)
  return payByNow() === 'wallet' ? Boolean(flow.evm) : refundReady()
}

export const reviewReady = () => !tokensPaused() && hasDestination() && hasPayer() && !flow.busy

/** Where each screen's back arrow goes: a wallet's code back to the swap (or to a swap already running). */
export function backFrom(view: View): View {
  if ((view === 'connect-bch' || view === 'connect-evm') && session.swap) return 'track'
  return 'main'
}
