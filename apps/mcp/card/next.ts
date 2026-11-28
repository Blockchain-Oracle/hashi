// What the swap's one button does next (use-swap.ts `step`): the first thing missing wins, in hashi.cash's order, until
// it's Review swap.
//
//   into Bitcoin Cash:  the paying wallet (unless sent yourself) → the address typed, if any, is valid → the Bitcoin
//                       Cash wallet it lands in (unless an address was typed) → a refund address when sent yourself
//   out of it:          the Bitcoin Cash wallet that pays → the address it goes to, or the wallet that receives

import { notEnough } from './balances'
import {
  assetOf,
  customBch,
  direction,
  flow,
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
  | { kind: 'fix-recipient' }
  | { kind: 'needs-refund' }
  | { kind: 'needs-recipient' }
  | { kind: 'insufficient'; symbol: string }
  | { kind: 'finding' }
  | { kind: 'no-route' }
  | { kind: 'paused' }
  | { kind: 'review' }

export function nextStep(): Step {
  if (!(Number(state.amount) > 0)) return { kind: 'enter-amount' }
  if (direction() === 'in') {
    if (payByNow() === 'wallet' && !flow.evm) return { kind: 'connect-evm' }
    if (customBch() && !pastedReady()) return { kind: 'fix-recipient' }
    if (!customBch() && !flow.dest) return { kind: 'connect-bch' }
    if (payByNow() === 'send' && !refundReady()) return { kind: 'needs-refund' }
  } else {
    if (!flow.bchSession) return { kind: 'connect-bch' }
    if (receiveByNow() === 'paste' && !payoutReady()) return { kind: 'needs-recipient' }
    if (receiveByNow() === 'wallet' && !flow.evm) return { kind: 'connect-evm' }
  }
  if (notEnough()) return { kind: 'insufficient', symbol: assetOf(state.from).symbol }
  if (state.loading) return { kind: 'finding' }
  if (!selectedRoute()) return { kind: 'no-route' }
  if (tokensPaused()) return { kind: 'paused' }
  return { kind: 'review' }
}
