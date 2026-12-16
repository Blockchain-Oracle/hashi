// What the swap's one button does next (use-swap.ts `step`): the first thing missing wins, in hashi.cash's order, until
// it's Review swap.
//
//   into Bitcoin Cash:  the paying wallet (unless sent yourself) → the address typed, if any, is one → the Bitcoin Cash
//                       wallet it lands in (unless an address was typed) → a refund address when sent yourself
//   out of it:          the Bitcoin Cash wallet that pays → the address it goes to, or the wallet that receives

import { notEnough, shortOnGas } from './balances'
import {
  assetOf,
  customBch,
  direction,
  flow,
  needsGasless,
  pastedReady,
  payByNow,
  payoutReady,
  receiveByNow,
  refundReady,
  selectedRoute,
  state,
  tokensPaused,
} from './state'

export type Step =
  | { kind: 'enter-amount' }
  | { kind: 'connect-evm' }
  | { kind: 'connect-bch' }
  /** An address was typed, and isn't one on its network. */
  | { kind: 'fix-address' }
  | { kind: 'needs-refund' }
  | { kind: 'needs-recipient' }
  | { kind: 'insufficient'; symbol: string }
  | { kind: 'insufficient-gas'; symbol: string; chain: string }
  | { kind: 'finding' }
  | { kind: 'below-minimum'; amount: string; symbol: string }
  | { kind: 'no-route' }
  | { kind: 'paused' }
  | { kind: 'review' }

/** Every route finds it too small: the least any of them takes. */
function leastTaken(): string | undefined {
  const least = (state.quote?.unavailable ?? []).flatMap((u) => (u.minimum ? [u.minimum] : []))
  return least.sort((a, b) => Number(a) - Number(b))[0]
}

export function nextStep(): Step {
  if (!state.dollars && !(Number(state.amount) > 0)) return { kind: 'enter-amount' }
  if (direction() === 'in') {
    if (payByNow() === 'wallet' && !flow.evm) return { kind: 'connect-evm' }
    if (customBch() && !pastedReady()) return { kind: 'fix-address' }
    if (!customBch() && !flow.dest) return { kind: 'connect-bch' }
    if (payByNow() === 'send' && !refundReady())
      return { kind: flow.refund.trim() ? 'fix-address' : 'needs-refund' }
  } else {
    if (!flow.bchSession) return { kind: 'connect-bch' }
    if (receiveByNow() === 'paste' && !payoutReady())
      return { kind: flow.payoutPasted.trim() ? 'fix-address' : 'needs-recipient' }
    if (receiveByNow() === 'wallet' && !flow.evm) return { kind: 'connect-evm' }
  }
  const { symbol } = assetOf(state.from)
  if (notEnough()) return { kind: 'insufficient', symbol }
  if (state.loading) return { kind: 'finding' }
  if (!selectedRoute()) {
    const amount = leastTaken()
    return amount ? { kind: 'below-minimum', amount, symbol } : { kind: 'no-route' }
  }
  const gas = needsGasless() ? undefined : shortOnGas()
  if (gas) return { kind: 'insufficient-gas', ...gas }
  if (tokensPaused()) return { kind: 'paused' }
  return { kind: 'review' }
}
