// The pair being priced: flipping it (the square between the panels, as on hashi.cash) and picking a side's asset.
// One side is always a stablecoin and the other Bitcoin Cash: picking the same kind as the other side turns that side
// over to the last asset of the other kind used here.

import { assetOf, selectedRoute, state } from './state'

/** The last asset of each kind on either side, so turning a side over brings back what the person had. */
const last = { stable: 'USDC.base', bch: 'MUSD' }

function remember() {
  for (const key of [state.from, state.to]) last[assetOf(key).kind] = key
}

/** Picks `key` for one side; the other side turns over if it is the same kind. */
export function pickAsset(side: 'pay' | 'receive', key: string) {
  remember()
  const kind = assetOf(key).kind
  const other = side === 'pay' ? state.to : state.from
  const replacement = assetOf(other).kind === kind ? (kind === 'stable' ? last.bch : last.stable) : other
  if (side === 'pay') {
    state.from = key
    state.to = replacement
  } else {
    state.to = key
    state.from = replacement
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
  if (received && Number(received) > 0) state.amount = String(Number(received))
  state.selected = null
}
