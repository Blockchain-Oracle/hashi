// The approval's questions, one per screen: where it lands (step 1) and how it's paid (step 2), with the screens
// that take an address (paste one, or give a refund address when sending it yourself). Both directions: into
// Bitcoin Cash it lands in a Bitcoin Cash wallet; out of it, at an address on the stablecoin's chain.

import { BCH_WALLETS, chainName } from '../assets'
import { logo } from '../config'
import { ICONS } from '../icons'
import {
  assetOf,
  backFrom,
  direction,
  flow,
  pastedReady,
  payoutReady,
  refundReady,
  selectedRoute,
  stableAsset,
  stableKind,
  state,
} from '../state'
import { choice, field, stepHead } from '../ui/controls'
import { esc, frame, short, showAmount } from '../ui/html'

const BCH_LOGOS = BCH_WALLETS.map((w) => w.icon)
const EVM_LOGOS = ['metamask.svg', 'rainbow.svg', 'trust.svg', 'coinbase.svg']

/** A paired wallet's own logo when it's one of the four Hashi names, otherwise a wallet icon. */
function walletIcon(name: string | undefined) {
  const known = BCH_WALLETS.find((w) => w.name.toLowerCase() === name?.toLowerCase())
  return known ? `<img src="${logo(known.icon)}" alt="">` : ICONS.wallet
}

const errorLine = () => (flow.error ? `<p class="err center" role="alert">${esc(flow.error)}</p>` : '')

/** Step 1: where it lands, in the wallet or at the address for what arrives. */
export function renderDestination() {
  return direction() === 'out' ? renderPayoutDestination() : renderBchDestination()
}

/** Into Bitcoin Cash: a Bitcoin Cash wallet (by code), an address, or the one this browser remembers. */
function renderBchDestination() {
  const token = state.to !== 'BCH'
  const known = flow.dest
    ? choice({
        id: 'dest:known',
        icon: walletIcon(flow.dest.wallet),
        title: `Use ${flow.dest.wallet ?? 'this wallet'}`,
        detail: short(token ? (flow.dest.token ?? flow.dest.address) : flow.dest.address, 8, 6),
      })
    : pastedReady()
      ? choice({
          id: 'dest:known',
          icon: ICONS.wallet,
          title: 'Use this address',
          detail: short(flow.pasted, 8, 6),
        })
      : ''
  frame(
    `${stepHead(backFrom('dest'), `Where should the ${state.to} land?`, 'A Bitcoin Cash wallet of yours.', 1)}
  <div class="choices">${known}
    ${choice({ id: 'dest:wallet', icon: ICONS.wallet, title: 'Connect a wallet', detail: 'Scan a code with your wallet app', logos: BCH_LOGOS })}
    ${choice({ id: 'dest:paste', icon: ICONS.bank, title: 'Paste an address', detail: token ? `From a wallet that holds ${state.to}` : 'Any Bitcoin Cash address' })}
  </div>${errorLine()}`,
    { live: false },
  )
}

/**
 * Out of Bitcoin Cash: the stablecoin lands at a wallet on its chain (connected by its code) or at any address typed,
 * an exchange's deposit address included. On Solana the card takes a typed address.
 */
function renderPayoutDestination() {
  const stable = stableAsset()
  const chain = chainName(stable.chain)
  const solana = stableKind() === 'solana'
  const known =
    flow.evm && !solana
      ? choice({
          id: 'dest:known',
          icon: ICONS.wallet,
          title: `Use ${flow.evm.name}`,
          detail: short(flow.evm.address, 6, 4),
        })
      : payoutReady()
        ? choice({
            id: 'dest:known',
            icon: ICONS.wallet,
            title: 'Use this address',
            detail: short(flow.payoutPasted, 6, 6),
          })
        : ''
  frame(
    `${stepHead(backFrom('dest'), `Where should the ${stable.symbol} land?`, `A wallet or an exchange, on ${chain}.`, 1)}
  <div class="choices">${known}
    ${solana ? '' : choice({ id: 'dest:wallet', icon: ICONS.wallet, title: 'Connect a wallet', detail: 'Scan a code with your wallet app', logos: EVM_LOGOS })}
    ${choice({ id: 'dest:paste', icon: ICONS.bank, title: 'Paste an address', detail: `Your wallet, or your exchange's ${stable.symbol} deposit address` })}
  </div>${errorLine()}`,
    { live: false },
  )
}

export function renderPaste() {
  if (direction() === 'out') {
    const stable = stableAsset()
    const chain = chainName(stable.chain)
    const solana = stableKind() === 'solana'
    const sub = solana
      ? 'Use a wallet you own: some exchanges miss payments sent by a Solana program.'
      : `A wallet, or your exchange's ${stable.symbol} deposit address for ${chain}.`
    return frame(
      `${stepHead(backFrom('paste'), `Paste your ${chain} address`, sub, 1)}
  <div class="form">${field('pasteStable', `${stable.symbol} address on ${chain}`, flow.payoutPasted, solana ? 'A Solana wallet address' : '0x…')}</div>
  <div class="actions"><button class="btn xl secondary" id="continuePaste" ${payoutReady() ? '' : 'disabled'}>Continue</button></div>`,
      { live: false },
    )
  }
  const token = state.to !== 'BCH'
  frame(
    `${stepHead(backFrom('paste'), 'Paste your Bitcoin Cash address', token ? `${state.to} is a CashToken: use Paytaca, Cashonize or Selene.` : '', 1)}
  <div class="form">${field('pasteBch', 'Bitcoin Cash address', flow.pasted, 'bitcoincash:q… or z…')}</div>
  <div class="actions"><button class="btn xl secondary" id="continuePaste" ${pastedReady() ? '' : 'disabled'}>Continue</button></div>`,
    { live: false },
  )
}

/** Into Bitcoin Cash, step 2: a wallet that approves it here, or sending it yourself (NEAR Intents only). */
export function renderPayBy() {
  const pay = assetOf(state.from)
  const chain = chainName(pay.chain)
  const thor = selectedRoute()?.provider === 'thorchain'
  const known = flow.evm
    ? choice({
        id: 'pay:known',
        icon: ICONS.wallet,
        title: `Use ${flow.evm.name}`,
        detail: short(flow.evm.address, 6, 4),
      })
    : ''
  frame(
    `${stepHead(backFrom('payby'), 'How do you pay?', `${showAmount(state.amount, pay.symbol)} ${pay.symbol} on ${chain}.`, 2)}
  <div class="choices">${known}
    ${choice({ id: 'pay:wallet', icon: ICONS.wallet, title: 'Connect a wallet', detail: 'Approve it in your wallet app', logos: EVM_LOGOS })}
    ${choice({ id: 'pay:send', icon: ICONS.qr, title: 'Send it yourself', detail: thor ? 'THORChain takes a connected wallet' : 'From an exchange or any wallet', off: thor })}
  </div>${errorLine()}`,
    { live: false },
  )
}

export function renderRefund() {
  const pay = assetOf(state.from)
  const chain = chainName(pay.chain)
  const solana = pay.chain === 'solana'
  frame(
    `${stepHead(backFrom('refund'), 'Where should a refund go?', `If the swap can't go through, the ${pay.symbol} comes back here.`, 2)}
  <div class="form">${field('refund', `Your ${chain} address`, flow.refund, solana ? 'A Solana wallet you own' : '0x… wallet or exchange deposit')}
    ${solana ? '<p class="note">Use a wallet you own: some exchanges miss refunds sent by a Solana program.</p>' : ''}</div>
  <div class="actions"><button class="btn xl secondary" id="continueRefund" ${refundReady() ? '' : 'disabled'}>Continue</button></div>`,
    { live: false },
  )
}
