// Connecting wallets, as hashi.cash's connect dialogs do: the wallet's code opens on a screen of its own and the card
// goes back to the swap the moment it connects (or, for a swap already started, goes on paying it). How it's paid and
// where it lands are chosen on the swap itself (pay-by.tsx), so nothing here asks a question of its own.

import { report } from './host'
import { direction, flow, selectedRoute, session, stableAsset, state, type View } from './state'
import { payFromBch, payFromWallet } from './swap'
import { render } from './views'
import { pairBch } from './wallets/bch'

const wallet = () => import('./wallets/evm')

export function go(view: View) {
  state.view = view
  flow.error = ''
  render()
}

/** The chain of the stablecoin wallet: the running swap's, or the one being priced. */
const stableChain = () => session.swap?.pay.chain ?? stableAsset().chain

/** The Bitcoin Cash wallet, by its code: where it lands going in, what pays coming out. Back to the swap once paired. */
export function connectBchWallet() {
  go('connect-bch')
  if (!flow.bchPairing) void pairBch(() => state.view === 'connect-bch' && go('main'))
}

/** The stablecoin wallet, by WalletConnect's code: what pays going in, where it lands coming out. */
export function connectEvmWallet() {
  go('connect-evm')
  void wallet().then((w) => w.pairWallet(stableChain(), () => state.view === 'connect-evm' && go('main')))
}

/** The receive panel's Connect chip: the wallet that receives (Bitcoin Cash going in, the stablecoin coming out). */
export const connectDestination = () => (direction() === 'in' ? connectBchWallet() : connectEvmWallet())

/** Review swap: the last look before any wallet is asked. */
export function openReview() {
  report('review opened', true, { route: selectedRoute()?.provider, direction: direction() })
  go('review')
}

/** pay-by.tsx's switches: how it's paid going in, where the stablecoin goes coming out. */
export function setPayBy(value: 'wallet' | 'send') {
  flow.payBy = value
  render()
}
export function setReceiveBy(value: 'wallet' | 'paste') {
  flow.payoutMode = value
  render()
}

/** For a swap already started into Bitcoin Cash: the paying wallet's code, then its deposit as soon as it connects. */
export function connectPayingWallet() {
  go('connect-evm')
  void wallet().then((w) =>
    w.pairWallet(stableChain(), () => {
      go('track')
      void payFromWallet()
    }),
  )
}

/** From the tracker of a swap out of Bitcoin Cash: pair the paying wallet again, then go on paying. */
export function reconnectPayingBchWallet() {
  // A code of its own, so a code opened earlier from the swap can't send this one back to the swap instead.
  flow.bchSession = null
  flow.bchPairing = null
  go('connect-bch')
  void pairBch(() => {
    if (state.view !== 'connect-bch') return
    go('track')
    void payFromBch()
  })
}

/**
 * A new code after one expired, stuck or failed, for whichever wallet that screen was connecting: for a swap already
 * started, the wallet that pays it (which then pays at once); before that, back to the swap once it connects.
 */
export function newBchCode() {
  if (session.swap) return reconnectPayingBchWallet()
  flow.bchPairing = null
  connectBchWallet()
}
export function newEvmCode() {
  if (session.swap && session.swap.direction === 'in') return connectPayingWallet()
  connectEvmWallet()
}
