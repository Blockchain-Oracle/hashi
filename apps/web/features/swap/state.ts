import {
  BCH_ASSETS,
  type BchAssetId,
  isDollarCoin,
  OUTSIDE_COINS,
  type OutsideCoin,
} from '@/lib/constants/assets'
import { CHAINS } from '@/lib/constants/chains'
import { DEFAULT_SLIPPAGE_BPS } from '@/lib/constants/limits'
import type { Direction, RouteVia } from '@/lib/engine/types'

/**
 * The swap card's state. One side may be a coin on another chain (bridged through NEAR Intents or THORChain),
 * or both sides may be on Bitcoin Cash (PUSD, MUSD, BCH, traded on Cauldron alone). A pick always stays where the
 * person put it; only a pair Hashi cannot carry (both sides on other chains) changes the other side, and then the
 * card says so (`notice`). Picking the asset already on the other side swaps the two.
 */

export interface SwapState {
  direction: Direction
  /** The other chain's side of a bridged pair; remembered while the pair stays on Bitcoin Cash. */
  coin: OutsideCoin
  /** Bridged: the Bitcoin Cash side. Local: what the person receives. */
  bchAsset: BchAssetId
  /** Local: what the person pays. Otherwise remembered for the next local pair. */
  bchFrom: BchAssetId
  /** What the person typed, in the asset `exact` names. */
  amount: string
  /** Which side they typed it on: what to pay, or what should arrive (the other side is worked out). */
  exact: Side
  slippageBps: number
  /** A custom destination; empty means the connected wallet. */
  recipient: string
  /** The route the person picked; null follows the best return. */
  provider: RouteVia | null
  /**
   * Into Bitcoin Cash: pay from a connected wallet, or send it yourself from an exchange or any wallet (NEAR
   * Intents only; Hashi shows where to send and watches for it).
   */
  payBy: 'wallet' | 'send'
  /** Sending it yourself: where a refund goes, an address of the person's own on the paying chain. */
  refundTo: string
  /** Out of Bitcoin Cash: the coin lands in a connected wallet, or at an address typed in (`recipient`). */
  receiveBy: 'wallet' | 'address'
  /** Why the other side just changed, shown on the card until the next change. */
  notice: string | null
}

export type PickedAsset = { kind: 'coin'; coin: OutsideCoin } | { kind: 'bch'; id: BchAssetId }
export type Side = 'pay' | 'receive'

export type SwapAction =
  | { type: 'amount'; value: string; side?: Side }
  | { type: 'pick'; side: Side; asset: PickedAsset }
  | { type: 'flip'; amount: string }
  | { type: 'slippage'; bps: number }
  | { type: 'recipient'; value: string }
  | { type: 'route'; provider: RouteVia | null }
  | { type: 'payBy'; value: 'wallet' | 'send' }
  | { type: 'refundTo'; value: string }
  | { type: 'receiveBy'; value: 'wallet' | 'address' }
  /** A whole swap from outside the card ("Do it again"), read as a link would be. */
  | { type: 'load'; params: URLSearchParams }

const DEFAULT_COIN = OUTSIDE_COINS[0] as OutsideCoin

export const INITIAL_STATE: SwapState = {
  direction: 'in',
  coin: DEFAULT_COIN,
  bchAsset: 'PUSD',
  bchFrom: 'BCH',
  amount: '',
  exact: 'pay',
  slippageBps: DEFAULT_SLIPPAGE_BPS,
  recipient: '',
  provider: null,
  payBy: 'wallet',
  refundTo: '',
  receiveBy: 'wallet',
  notice: null,
}

/** What is on each side right now. */
export function sidesOf(state: SwapState): { pay: PickedAsset; receive: PickedAsset } {
  const coin: PickedAsset = { kind: 'coin', coin: state.coin }
  const bch: PickedAsset = { kind: 'bch', id: state.bchAsset }
  switch (state.direction) {
    case 'in':
      return { pay: coin, receive: bch }
    case 'out':
      return { pay: bch, receive: coin }
    case 'local':
      return { pay: { kind: 'bch', id: state.bchFrom }, receive: bch }
  }
}

/** The state for a pay and receive asset (never two from other chains: the pick resolves that first). */
function withSides(state: SwapState, pay: PickedAsset, receive: PickedAsset): SwapState {
  if (pay.kind === 'coin' && receive.kind === 'bch') {
    return { ...state, direction: 'in', coin: pay.coin, bchAsset: receive.id }
  }
  if (pay.kind === 'bch' && receive.kind === 'coin') {
    return { ...state, direction: 'out', coin: receive.coin, bchAsset: pay.id }
  }
  if (pay.kind === 'bch' && receive.kind === 'bch') {
    return { ...state, direction: 'local', bchFrom: pay.id, bchAsset: receive.id }
  }
  return state
}

function sameAsset(a: PickedAsset, b: PickedAsset) {
  if (a.kind === 'coin' && b.kind === 'coin') return a.coin === b.coin
  if (a.kind === 'bch' && b.kind === 'bch') return a.id === b.id
  return false
}

/** A typed amount still means the same in another dollar coin, or in the same coin on another chain. */
function keepsMeaning(a: PickedAsset, b: PickedAsset) {
  const [from, to] = [a, b].map((x) => (x.kind === 'coin' ? x.coin.symbol : x.id)) as [string, string]
  return from === to || (isDollarCoin(from) && isDollarCoin(to))
}

export function swapReducer(state: SwapState, action: SwapAction): SwapState {
  switch (action.type) {
    case 'load':
      return { ...stateFromParams(action.params), slippageBps: state.slippageBps }
    case 'amount':
      return { ...state, amount: cleanAmount(action.value), exact: action.side ?? 'pay', notice: null }
    case 'slippage':
      return { ...state, slippageBps: action.bps }
    case 'recipient':
      return { ...state, recipient: action.value }
    case 'route':
      return { ...state, provider: action.provider }
    case 'payBy':
      return { ...state, payBy: action.value }
    case 'refundTo':
      return { ...state, refundTo: action.value }
    case 'receiveBy':
      // Back to the wallet: an address typed earlier no longer applies.
      return { ...state, receiveBy: action.value, ...(action.value === 'wallet' ? { recipient: '' } : {}) }
    case 'flip': {
      const { pay, receive } = sidesOf(state)
      return {
        ...withSides(state, receive, pay),
        amount: action.amount,
        exact: 'pay',
        recipient: '',
        provider: null,
        notice: null,
      }
    }
    case 'pick': {
      const { side, asset } = action
      const { pay, receive } = sidesOf(state)
      const other = side === 'pay' ? receive : pay
      let nextPay = pay
      let nextReceive = receive
      let notice: string | null = null

      if (sameAsset(asset, other)) {
        // The asset already on the other side: the two swap places.
        nextPay = receive
        nextReceive = pay
      } else {
        if (side === 'pay') nextPay = asset
        else nextReceive = asset
        if (asset.kind === 'coin' && other.kind === 'coin') {
          // Between two other chains is not a Hashi route: keep the pick, put back the Bitcoin Cash asset last on
          // screen on the other side.
          const fallback: PickedAsset = { kind: 'bch', id: state.bchAsset }
          if (side === 'pay') nextReceive = fallback
          else nextPay = fallback
          notice = `${side === 'pay' ? 'You receive' : 'You pay'} is now ${fallback.id}: one side of a Hashi swap is always on Bitcoin Cash.`
        }
      }

      const next = withSides(state, nextPay, nextReceive)
      // An address belongs to the network it was given for: the same 0x… on another network can be an exchange's
      // deposit address that never sees the money. A new direction or network asks again.
      const sameNetwork = next.direction === state.direction && next.coin.chain === state.coin.chain
      if (!notice && !sameNetwork && state.recipient && next.direction === 'out' && state.direction === 'out')
        notice = `That address was for ${CHAINS[state.coin.chain].name}. Pick where it goes on ${CHAINS[next.coin.chain].name}.`
      const keepAmount =
        state.exact === 'pay' ? keepsMeaning(pay, nextPay) : keepsMeaning(receive, nextReceive)
      return {
        ...next,
        ...(keepAmount ? {} : { amount: '', exact: 'pay' as const }),
        recipient:
          sameNetwork || (next.direction === 'in' && state.direction === 'in') ? state.recipient : '',
        refundTo: next.coin.chain === state.coin.chain ? state.refundTo : '',
        provider: null,
        notice,
      }
    }
  }
}

/** Digits and one decimal point; a leading "." becomes "0.". */
export function cleanAmount(text: string): string {
  const normalized = text.replace(',', '.').replace(/[^0-9.]/g, '')
  const [whole = '', ...rest] = normalized.split('.')
  const value = rest.length ? `${whole}.${rest.join('')}` : whole
  return value.startsWith('.') ? `0${value}` : value
}

export function coinId(coin: Pick<OutsideCoin, 'symbol' | 'chain'>) {
  return `${coin.symbol}.${coin.chain}`
}

function findCoin(id: string | null): OutsideCoin | undefined {
  return id ? OUTSIDE_COINS.find((s) => coinId(s) === id) : undefined
}

function isBchAsset(id: string | null): id is BchAssetId {
  return id !== null && id in BCH_ASSETS
}

/**
 * Reads `?from=USDC.base&to=PUSD&amount=25`, the reverse, or a Bitcoin Cash pair (`?from=PUSD&to=MUSD`); `receive=25`
 * in place of `amount` is what should arrive. Anything unknown falls back to the default.
 */
export function stateFromParams(params: URLSearchParams): SwapState {
  const from = params.get('from')
  const to = params.get('to')
  const wanted = cleanAmount(params.get('receive') ?? '')
  const typed: Pick<SwapState, 'amount' | 'exact'> = wanted
    ? { amount: wanted, exact: 'receive' }
    : { amount: cleanAmount(params.get('amount') ?? ''), exact: 'pay' }
  const fromCoin = findCoin(from)
  const toCoin = findCoin(to)
  if (fromCoin && isBchAsset(to)) {
    return { ...INITIAL_STATE, direction: 'in', coin: fromCoin, bchAsset: to, ...typed }
  }
  if (isBchAsset(from) && toCoin) {
    return { ...INITIAL_STATE, direction: 'out', coin: toCoin, bchAsset: from, ...typed }
  }
  if (isBchAsset(from) && isBchAsset(to) && from !== to) {
    return { ...INITIAL_STATE, direction: 'local', bchFrom: from, bchAsset: to, ...typed }
  }
  return { ...INITIAL_STATE, ...typed }
}

export function paramsFromState(state: SwapState): string {
  const coin = coinId(state.coin)
  const params = new URLSearchParams(
    state.direction === 'in'
      ? { from: coin, to: state.bchAsset }
      : state.direction === 'out'
        ? { from: state.bchAsset, to: coin }
        : { from: state.bchFrom, to: state.bchAsset },
  )
  if (state.amount) params.set(state.exact === 'pay' ? 'amount' : 'receive', state.amount)
  return params.toString()
}
