// The last look before any wallet is asked (review-dialog.tsx, cut to what a chat card needs): both legs and the
// route, where it lands and what pays (each leads back to the swap, where they're chosen), the least that arrives,
// the time, the fees, and Pay no gas when it's offered. Then one button.

import { comesBackNote, slippageFor } from '../../../web/lib/engine/slippage'
import { chainName, coinOf } from '../assets'
import { balanceText, notEnough, payBalance } from '../balances'
import { logo } from '../config'
import { ICONS } from '../icons'
import {
  assetOf,
  customBch,
  destinationAddress,
  direction,
  flow,
  gaslessOffered,
  needsGasless,
  payByNow,
  payNoGas,
  receiveByNow,
  reviewReady,
  selectedRoute,
  state,
  tokensPaused,
} from '../state'
import type { CardRoute } from '../types'
import { leg, stepHead } from '../ui/controls'
import { esc, exactAmount, frame, providerLogo, short, showAmount, spinner } from '../ui/html'
import { renderMain } from './main'

/** A row that names a choice made on the swap, and leads back to it. */
const editRow = (term: string, text: string) =>
  `<div><dt>${term}</dt><dd><button class="edit" data-view="main">${text}${ICONS.chevronRight}</button></dd></div>`

/** Under an amount, where it is: its network, or the token's name on Bitcoin Cash. */
const where = (symbol: string, chain: string) =>
  chain === 'bch' && symbol !== 'BCH' ? (coinOf(symbol)?.name ?? '') : chainName(chain)

function legs(route: CardRoute) {
  const pay = assetOf(state.from)
  const receive = assetOf(state.to)
  // Out of Bitcoin Cash with a token, Cauldron's sale comes first; into it, the bridge comes first.
  const arrow = ' <span aria-hidden="true">→</span> '
  const cauldron = route.via ? `<img src="${logo('cauldron.png')}" alt="">${esc(route.via)}` : ''
  const bridge = `<img src="${providerLogo(route.provider)}" alt="">${esc(route.name)}`
  const order = !cauldron
    ? bridge
    : direction() === 'out'
      ? `${cauldron}${arrow}${bridge}`
      : `${bridge}${arrow}${cauldron}`
  const via = `<span class="nm">${order}</span>`
  return `<div class="legsum">${leg('You pay', exactAmount(state.amount), pay.symbol, pay.chain, route.usdIn, where(pay.symbol, pay.chain))}
    <div class="via">${ICONS.arrowDown}${via}</div>
    ${leg('You receive', showAmount(route.amountOut, route.unit), receive.symbol, receive.chain, route.usdOut, where(receive.symbol, receive.chain))}</div>`
}

/** What the paying wallet holds, under its name: red when it's less than the swap. */
function holds() {
  const balance = payBalance()
  if (balance === undefined) return ''
  const symbol = assetOf(state.from).symbol
  return `<small class="holds${notEnough() ? ' short' : ''}">Holds <span class="mono">${esc(balanceText(balance))}</span> ${esc(symbol)}</small>`
}

/** Where it lands, and what pays, as the review's two rows say them. */
function sides() {
  const address = `<span class="mono">${esc(short(destinationAddress()))}</span>`
  if (direction() === 'out') {
    const wallet = receiveByNow() === 'wallet' && flow.evm ? `${esc(flow.evm.name)} · ` : ''
    const bch = flow.bchSession
    return {
      lands: `${wallet}${address}`,
      pays: bch
        ? `${esc(bch.wallet)} · <span class="mono">${esc(short(bch.address))}</span>${holds()}`
        : 'Your Bitcoin Cash wallet',
    }
  }
  const selfSend = payByNow() === 'send'
  return {
    lands: `${esc(!customBch() && flow.dest?.wallet ? `${flow.dest.wallet} · ` : '')}${address}`,
    pays: selfSend
      ? 'You send it'
      : `${esc(flow.evm?.name ?? 'Wallet')} · <span class="mono">${esc(short(flow.evm?.address ?? ''))}</span>${holds()}`,
  }
}

export function renderReview() {
  const route = selectedRoute()
  if (!route || !state.quote) {
    state.view = 'main'
    return renderMain()
  }
  const pay = assetOf(state.from)
  const selfSend = payByNow() === 'send'
  const offerGasless = gaslessOffered()
  const locked = needsGasless()
  const gasless = payNoGas()
  const { lands, pays } = sides()
  const fees = (gasless ? route.feeTotalGasless : route.feeTotal) ?? ''
  const gasRow = offerGasless
    ? `<div class="gas"><dt>Pay no gas<small>${locked ? `You have no ETH on ${esc(chainName(pay.chain))}; you sign, and Hashi pays the gas.` : `You sign; Hashi pays the ${esc(chainName(pay.chain))} gas.`}</small></dt><dd><button class="toggle" id="gasless" role="switch" aria-checked="${gasless}" aria-label="Pay no gas"${locked ? ' disabled' : ''}><i></i></button></dd></div>`
    : ''
  const problem = tokensPaused()
    ? `Swaps into ${state.to} are paused for a moment. Choose BCH, or try again shortly.`
    : flow.error

  frame(
    `${stepHead('main', 'Review swap', selfSend ? `Nothing moves until you send the ${pay.symbol}.` : 'Nothing moves until you approve in your wallet.')}
  ${legs(route)}
  <dl class="rows">
    ${editRow('Lands at', lands)}
    ${editRow('Pays from', pays)}
    ${direction() === 'out' ? `<div><dt>Approvals</dt><dd>${esc(route.approvals)} in your Bitcoin Cash wallet</dd></div>` : ''}
    <div><dt>You get at least</dt><dd><span class="mono">${esc(route.atLeast)}</span> ${esc(route.unit)}</dd></div>
    <div><dt>Arrives in</dt><dd>${esc(route.eta)}</dd></div>
    ${fees ? `<div><dt>Fees</dt><dd class="mono">${esc(fees)}</dd></div>` : ''}
    ${direction() === 'out' && state.quote.bchGasPaid ? '<div><dt>Bitcoin Cash network fee</dt><dd class="paid">Paid by Hashi</dd></div>' : ''}
    ${gasRow}
  </dl>
  ${direction() === 'out' ? `<p class="safety">${ICONS.info}<span>${esc(comesBackNote(route.provider, slippageFor('out')))}</span></p>` : ''}
  ${problem ? `<p class="err center" role="alert">${esc(problem)}</p>` : ''}
  <div class="actions"><button class="btn xl primary" id="start" ${reviewReady() && !notEnough() ? '' : 'disabled'}>${flow.busy === 'starting' ? `${spinner}Starting…` : notEnough() ? `Not enough ${esc(assetOf(state.from).symbol)}` : 'Start swap'}</button></div>`,
    { live: false },
  )
}
