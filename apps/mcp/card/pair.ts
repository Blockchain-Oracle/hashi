// The pair being priced: flipping it (the square between the panels, as on hashi.cash) and picking a side's coin. One
// side is always on Bitcoin Cash and the other on another network: picking the same kind as the other side turns that
// side over to the last coin of the other kind used here.

import { chainKind } from './assets'
import { assetOf, flow, outsideAsset, selectedRoute, state } from './state'

/** The last coin of each kind on either side, so turning a side over brings back what the person had. */
const last = { outside: 'USDC.base', bch: 'MUSD' }

function remember() {
  for (const key of [state.from, state.to]) last[assetOf(key).kind] = key
}

/** What the other side becomes when a coin of its own kind is picked here (the coin list says so first). */
export const turnsInto = (other: string) => (assetOf(other).kind === 'outside' ? last.bch : last.outside)

/** Picks `key` for one side; the other side turns over if it is the same kind. */
export function pickAsset(side: 'pay' | 'receive', key: string) {
  remember()
  const addressKind = chainKind(outsideAsset().chain)
  const other = side === 'pay' ? state.to : state.from
  const kept = assetOf(other).kind === assetOf(key).kind ? turnsInto(other) : other
  if (side === 'pay') {
    state.from = key
    state.to = kept
  } else {
    state.to = key
    state.from = kept
  }
  // An address typed for one kind of network is never carried over to another.
  if (chainKind(outsideAsset().chain) !== addressKind) {
    flow.refund = ''
    flow.payoutPasted = ''
  }
  state.selected = null
}

/**
 * Swaps the sides. What was received becomes what is paid, so the amount stays about the same in value: 50 USDC →
 * 0.25 BCH flips to 0.25 BCH → about 50 USDC.
 */
export function flipPair() {
  remember()
  const received = selectedRoute()?.amountOut.replace(/,/g, '')
  ;[state.from, state.to] = [state.to, state.from]
  if (received && Number(received) > 0) state.amount = received
  state.selected = null
}
