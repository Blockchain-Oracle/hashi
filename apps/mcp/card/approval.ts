// The approval as a few short screens, one question each: where it lands, how it's paid, then the review. Anything
// already known (an address this browser remembers, a wallet still connected) is skipped, so a returning person goes
// from the routes to the review in one tap.
//
//   into Bitcoin Cash:  where it lands = a Bitcoin Cash wallet or address;  it's paid by a wallet, or sent yourself
//   out of it:          where it lands = a wallet or address on the stablecoin's chain;  the Bitcoin Cash wallet pays

import { report } from './host'
import { recall } from './memory'
import {
  direction,
  flow,
  hasDestination,
  hasPayer,
  pastedReady,
  payoutReady,
  refundReady,
  selectedRoute,
  session,
  stableAsset,
  stableKind,
  state,
  type View,
} from './state'
import { payFromBch, payFromWallet } from './swap'
import { render } from './views'
import { pairBch } from './wallets/bch'

const wallet = () => import('./wallets/evm')

function go(view: View) {
  state.view = view
  flow.error = ''
  render()
}

/** The chain of the stablecoin wallet: the running swap's, or the one being priced. */
const stableChain = () => session.swap?.pay.chain ?? stableAsset().chain

/**
 * Step 2. Out of Bitcoin Cash the Bitcoin Cash wallet pays, by its code. Into it, on Solana the card takes the coins
 * sent yourself (a refund address); elsewhere the person chooses.
 */
function toPayStep() {
  if (direction() === 'out') return pairPayingBchWallet()
  if (stableKind() === 'solana') {
    flow.payBy = 'send'
    return go(refundReady() ? 'review' : 'refund')
  }
  go('payby')
}

const afterDestination = () => (hasPayer() ? go('review') : toPayStep())

/** Main view's "Approve in your wallet": the first screen that still has a question. */
export function openApproval() {
  recall()
  report('approval opened', true, { route: selectedRoute()?.provider, direction: direction() })
  void wallet().then((w) => w.restoreWallet())
  if (!hasDestination()) return go('dest')
  afterDestination()
}

/**
 * Step 1. Into Bitcoin Cash: a Bitcoin Cash wallet (its code on a screen of its own), an address, or the one
 * remembered. Out of it: the stablecoin wallet (WalletConnect), an address (an exchange's works), or the one known.
 */
export function chooseDestination(choice: 'wallet' | 'paste' | 'known') {
  if (direction() === 'out') return choosePayout(choice)
  if (choice === 'paste') {
    flow.destMode = 'paste'
    return go('paste')
  }
  if (choice === 'known') {
    // The paired wallet, or else the address typed last time.
    flow.destMode = flow.dest ? 'wallet' : 'paste'
    return afterDestination()
  }
  flow.destMode = 'wallet'
  go('connect-bch')
  if (!flow.bchPairing) void pairBch(() => state.view === 'connect-bch' && afterDestination())
}

function choosePayout(choice: 'wallet' | 'paste' | 'known') {
  if (choice === 'paste') {
    flow.payoutMode = 'paste'
    return go('paste')
  }
  if (choice === 'known') {
    flow.payoutMode = flow.evm ? 'wallet' : 'paste'
    return afterDestination()
  }
  flow.payoutMode = 'wallet'
  connectStableWallet(() => state.view === 'connect-evm' && afterDestination())
}

export function confirmPaste() {
  if (direction() === 'out' ? payoutReady() : pastedReady()) afterDestination()
}

/** Out of Bitcoin Cash, step 2: the Bitcoin Cash wallet that pays, paired by its code (a new code each time). */
function pairPayingBchWallet() {
  go('connect-bch')
  if (!flow.bchPairing) void pairBch(() => state.view === 'connect-bch' && go('review'))
}

/** Into Bitcoin Cash, step 2: the wallet that pays (WalletConnect, its code on its own screen), or sending it yourself. */
export function choosePayer(choice: 'wallet' | 'send' | 'known') {
  if (choice === 'send') {
    flow.payBy = 'send'
    return go('refund')
  }
  flow.payBy = 'wallet'
  if (choice === 'known' && flow.evm) return go('review')
  connectPayingWallet()
}

/** The stablecoin wallet's code (WalletConnect); `then` runs once it has connected. */
function connectStableWallet(then: () => void) {
  go('connect-evm')
  void wallet().then((w) => w.pairWallet(stableChain(), then))
}

/** The paying wallet's code. For a swap already started, its deposit is paid as soon as the wallet connects. */
export function connectPayingWallet() {
  const started = Boolean(session.swap)
  connectStableWallet(() => {
    if (started) {
      go('track')
      void payFromWallet()
    } else if (state.view === 'connect-evm') go('review')
  })
}

export function confirmRefund() {
  if (refundReady()) go('review')
}

/** From the tracker of a swap out of Bitcoin Cash: pair the paying wallet again, then go on paying. */
export function reconnectPayingBchWallet() {
  flow.bchSession = null
  go('connect-bch')
  if (!flow.bchPairing)
    void pairBch(() => {
      if (state.view !== 'connect-bch') return
      go('track')
      void payFromBch()
    })
}

/**
 * A new code after one expired, stuck or failed, for whichever wallet that screen was connecting: for a swap already
 * started, the wallet that pays it (which then pays at once); before that, the step the screen belongs to.
 */
export function newBchCode() {
  flow.bchPairing = null
  if (session.swap) return reconnectPayingBchWallet()
  if (direction() === 'out') return pairPayingBchWallet()
  chooseDestination('wallet')
}
export function newEvmCode() {
  if ((session.swap?.direction ?? direction()) === 'in') return connectPayingWallet()
  choosePayout('wallet')
}
