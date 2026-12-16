// The swap, laid out as swap-card.tsx: You pay over You receive (asset-panel.tsx: whose wallet, the amount, the coin, its
// dollars, the balance with 20%, 50% and Max, the least that arrives), the routes, how it's paid or where it goes
// (pay-by.tsx), and the one button (StepButton) that names what's missing until it's Review swap.

import type { OutsideCoin } from '../../../web/lib/constants/assets'
import { payoutNote } from '../../../web/lib/constants/payouts'
import { addressHint, chainName, coinOf } from '../assets'
import { balanceText, notEnough, payBalance, presets, typedUsd } from '../balances'
import { ICONS } from '../icons'
import { nextStep } from '../next'
import {
  assetOf,
  connectsOutside,
  customBch,
  direction,
  flow,
  outsideAsset,
  pastedReady,
  payByNow,
  payoutReady,
  receiveByNow,
  refundReady,
  selectedRoute,
  session,
  state,
} from '../state'
import { field } from '../ui/controls'
import { esc, frame, onChain, short, showAmount, spinner } from '../ui/html'
import { routeList } from './routes'

/**
 * side-menu.tsx's corner of each panel: whose money it is. The wallet that pays or receives, an address typed (in its own
 * colour, so it's never mistaken for a wallet), or a chip that connects the Bitcoin Cash one. On the other network the
 * switch above the big button asks. Never an address the person didn't give in this card.
 */
const walletChip = (address: string) =>
  `<span class="chip">${ICONS.wallet}<span class="mono">${esc(short(address))}</span></span>`
const connectChip = `<button class="chip connect" id="connectBch">${ICONS.wallet}Connect wallet</button>`

function payCorner() {
  if (direction() === 'out') return flow.bchSession ? walletChip(flow.bchSession.address) : connectChip
  if (payByNow() === 'send') return '<span class="chip">Sent by you</span>'
  return flow.evm ? walletChip(flow.evm.address) : ''
}

function receiveCorner() {
  const typed = (address: string) =>
    `<span class="chip custom">to <span class="mono">${esc(short(address))}</span></span>`
  if (direction() === 'out') {
    if (receiveByNow() === 'paste') return payoutReady() ? typed(flow.payoutPasted.trim()) : ''
    return flow.evm ? walletChip(flow.evm.address) : ''
  }
  const custom = customBch()
  if (custom && pastedReady()) return typed(custom)
  if (!flow.dest) return connectChip
  return walletChip(state.to === 'BCH' ? flow.dest.address : (flow.dest.token ?? flow.dest.address))
}

/** The last swap started here, still running (or just arrived): one row leads back to it. */
function resumeRow() {
  const last = session.resumable
  if (!last) return ''
  const icon = last.done ? ICONS.done : last.stopped ? ICONS.alert : spinner
  const waiting = last.payBy === 'send' ? `Waiting for your ${last.pay.symbol}` : 'Waiting for your approval'
  const title = last.done
    ? 'Your last swap arrived'
    : last.stopped
      ? 'Your last swap stopped'
      : last.status === 'quoted'
        ? waiting
        : 'Your swap is on its way'
  return `<button class="resume" id="resume"><span class="live">${icon}</span>
    <span class="rt"><b>${title}</b><span>${esc(last.pay.amount)} → ${esc(last.to)}</span></span><span class="go">View${ICONS.arrowRight}</span></button>`
}

/** What the paying wallet holds, in red when the swap is more, and the quick amounts. */
function payNote() {
  const balance = payBalance()
  const held =
    balance === undefined
      ? ''
      : `<span class="bal${notEnough() ? ' short' : ''}" title="In your wallet">${esc(balanceText(balance))}</span>`
  const quick = presets()
    .map((p) => `<button class="preset" data-use="${esc(p.amount)}">${p.label}</button>`)
    .join('')
  return `<span class="pnote">${held}${quick ? `<span class="presets">${quick}</span>` : ''}</span>`
}

const tokenButton = (id: string, key: string, what: string) => {
  const { symbol, chain } = assetOf(key)
  const network = esc(chainName(chain))
  return `<button class="token" id="${id}" aria-label="Choose what you ${what} (now ${esc(symbol)} on ${network})">${onChain(symbol, chain)}<span class="names"><span class="sym">${esc(symbol)}</span><span class="on">${network}</span></span>${ICONS.chevronDown}</button>`
}

/** pay-by.tsx Switch: two ways side by side, the chosen one filled in ink, so nobody misses the second. */
function switcher(label: string, value: string, options: { id: string; icon: string; text: string }[]) {
  return `<div class="switch" role="group" aria-label="${esc(label)}">${options
    .map(
      (o) =>
        `<button data-switch="${o.id}" aria-pressed="${o.id.endsWith(`:${value}`)}">${o.icon}<span>${esc(o.text)}</span></button>`,
    )
    .join('')}</div>`
}

/** The address field: what's wrong with what's typed, or what to know before typing (an exchange that would miss it). */
function addressField(id: string, label: string, value: string, ready: boolean, refund: boolean) {
  const { chain } = outsideAsset()
  const asset = coinOf(direction() === 'in' ? state.from : state.to)?.asset
  const coin = asset?.kind === 'coin' ? (asset.coin as OutsideCoin) : undefined
  const warning = coin && payoutNote(coin, refund)
  const note =
    value.trim() && !ready
      ? { text: `That isn’t a full ${chainName(chain)} address.`, bad: true }
      : warning?.warn
        ? { text: warning.text }
        : undefined
  return field(id, label, value, addressHint(chain), note)
}

/**
 * pay-by.tsx: into Bitcoin Cash, a wallet that approves it or sending it yourself (with a refund address, the connected
 * wallet's unless another is typed); out of it, a wallet that receives or an address typed. The card connects EVM
 * wallets, so on every other network the address field stands alone.
 */
function payBy() {
  const { symbol, chain } = outsideAsset()
  const choose = connectsOutside()
  const wallet = flow.evm?.name
  if (direction() === 'in') {
    const send = payByNow() === 'send'
    const ways = choose
      ? switcher('How you pay', send ? 'send' : 'wallet', [
          { id: 'payby:wallet', icon: ICONS.wallet, text: wallet ? `From ${wallet}` : 'Connect wallet' },
          { id: 'payby:send', icon: ICONS.qr, text: 'Send it yourself' },
        ])
      : ''
    const refund = send
      ? addressField(
          'refund',
          `Refunds go to, on ${chainName(chain)}`,
          flow.refund || (choose ? (flow.evm?.address ?? '') : ''),
          refundReady(),
          true,
        )
      : ''
    return `<div class="payby">${ways}${refund}</div>`
  }
  const paste = receiveByNow() === 'paste'
  const ways = choose
    ? switcher(`Where the ${symbol} goes`, paste ? 'paste' : 'wallet', [
        { id: 'receiveby:wallet', icon: ICONS.wallet, text: wallet ? `To ${wallet}` : 'Connect wallet' },
        { id: 'receiveby:paste', icon: ICONS.edit, text: 'Paste address' },
      ])
    : ''
  const address = paste
    ? addressField(
        'pasteOutside',
        `${symbol} goes to, on ${chainName(chain)}`,
        flow.payoutPasted,
        payoutReady(),
        false,
      )
    : ''
  return `<div class="payby">${ways}${address}</div>`
}

/** swap-card.tsx StepButton: the first thing missing, or Review swap. */
function stepButton() {
  const step = nextStep()
  const off = (text: string, kind = 'primary') => `<button class="btn xl ${kind}" disabled>${text}</button>`
  switch (step.kind) {
    case 'enter-amount':
      return off('Enter an amount')
    case 'connect-evm':
      return `<button class="btn xl secondary" id="connectEvm">${ICONS.wallet}Connect an EVM wallet</button>`
    case 'connect-bch':
      return `<button class="btn xl secondary" id="connectBch">${ICONS.wallet}<span>Connect <span class="wide-only">a </span>Bitcoin Cash wallet</span></button>`
    case 'fix-address':
      return off('Check the address')
    case 'needs-refund':
      return off('Add your refund address')
    case 'needs-recipient':
      return off('Add the address it goes to')
    case 'insufficient':
      return off(`Not enough ${esc(step.symbol)}`)
    case 'insufficient-gas':
      return off(`Not enough ${esc(step.symbol)} for gas on ${esc(step.chain)}`)
    case 'finding':
      return off(`${spinner}Finding routes…`, 'secondary')
    case 'below-minimum':
      return `<button class="btn xl secondary" data-use="${esc(step.amount)}">Too small. Use ${esc(step.amount)} ${esc(step.symbol)}</button>`
    case 'no-route':
      return off('No route right now', 'secondary')
    case 'paused':
      return off(`Swaps into ${esc(state.to)} are paused`, 'secondary')
    case 'review':
      return '<button class="btn xl primary" id="review">Review swap</button>'
  }
}

export function renderMain() {
  const pay = assetOf(state.from)
  const receive = assetOf(state.to)
  const route = state.loading || !(Number(state.amount) > 0) ? undefined : selectedRoute()
  const received = state.loading
    ? '<span class="amount"><span class="sk"></span></span>'
    : `<span class="amount text-amount${route ? '' : ' zero'}">${route ? esc(showAmount(route.amountOut, route.unit)) : '0'}</span>`
  const usd = (value: string | null | undefined) => `<span class="usd">${value ? esc(value) : ''}</span>`

  frame(
    `${resumeRow()}<div class="panel"><div class="phead"><label class="label-mono" for="amount">You pay</label>${payCorner()}</div>
      <div class="prow"><input class="amount text-amount" id="amount" inputmode="decimal" autocomplete="off" spellcheck="false" value="${esc(state.amount)}" placeholder="${state.loading ? '' : '0'}">${tokenButton('payPill', state.from, 'pay with')}</div>
      <div class="pfoot">${usd(route?.usdIn ?? typedUsd())}${payNote()}</div></div>
    <div class="flipper"><button class="flip" id="flip" aria-label="Swap the sides: pay with ${esc(receive.symbol)}, receive ${esc(pay.symbol)}">${ICONS.flipV}</button></div>
    <div class="panel"><div class="phead"><span class="label-mono">You receive</span>${receiveCorner()}</div>
      <div class="prow">${received}${tokenButton('recvPill', state.to, 'receive')}</div>
      <div class="pfoot">${usd(route?.usdOut)}${route ? `<span class="pnote">at least <span class="mono">${esc(showAmount(route.atLeast, route.unit))}</span></span>` : ''}</div></div>
  ${routeList(pay.symbol)}
  <div class="actions">${payBy()}${stepButton()}</div>`,
    { settings: true },
  )
}
