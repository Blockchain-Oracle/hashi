// The swap: You pay and You receive side by side (asset-panel.tsx), the routes (route-list.tsx), one button.

import { assetCaption, chainName } from '../assets'
import { balanceText, notEnough, payBalance, payMax } from '../balances'
import { logo } from '../config'
import { ICONS } from '../icons'
import { assetOf, destinationAddress, direction, selectedRoute, session, state } from '../state'
import type { CardRoute } from '../types'
import { amountClass, esc, frame, onChain, providerLogo, short, showAmount, spinner } from '../ui/html'

/** The caption under an amount: where the token lives, after its full name when the card is wide enough. */
function caption(symbol: string, chain: string) {
  const { name, where } = assetCaption(symbol, chain)
  return `<span class="cap">${name ? `<span class="cap-name">${esc(name)} </span>` : ''}${esc(where)}</span>`
}

const PROVIDERS = ['near', 'thorchain'] as const
const providerName = (p: string) => (p === 'near' ? 'NEAR Intents' : 'THORChain')

function routeRow(r: CardRoute, chosen: boolean) {
  // Out of Bitcoin Cash with a token, Cauldron's sale comes before the bridge; into it, after.
  const parts = r.via ? (direction() === 'out' ? [r.via, r.name] : [r.name, r.via]) : [r.name]
  const name = `<span class="nm">${parts.map((p, i) => (i === 0 ? `<span>${esc(p)}</span>` : `<span class="muted" aria-hidden="true">→</span><span class="muted">${esc(p)}</span>`)).join('')}</span>`
  const pills = `${r.best ? `<span class="pill vermilion">${ICONS.flash}Best return</span>` : ''}${r.fastest ? `<span class="pill ink">${ICONS.clock}Fastest</span>` : ''}`
  const meta = `<span>${ICONS.clock}${esc(r.eta)}</span>${r.fees ? `<span>${ICONS.gas}${esc(r.fees)}</span>` : ''}<span>${ICONS.signature}${esc(r.approvals)}</span>`
  return `<button class="route${r.best ? ' best' : ''}" data-route="${r.provider}" aria-pressed="${chosen}">
    <span class="rlogo"><img class="p" src="${providerLogo(r.provider)}" alt="">${r.via ? `<img class="c" src="${logo('cauldron.png')}" alt="">` : ''}</span>
    <span class="rtext"><span class="rname">${name}${pills}</span><span class="rmeta">${meta}</span></span>
    <span class="rout"><span class="n">${esc(showAmount(r.amountOut, r.unit))}</span><span class="u">${esc(r.unit)}</span></span></button>`
}

/** route-list.tsx while a provider is asked: its logo, its name, and a skeleton where the amount will be. */
const pendingRow = (
  p: string,
) => `<div class="asking"><span class="rlogo"><img class="p" src="${providerLogo(p)}" alt=""></span>
  <span class="txt">Asking ${providerName(p)}…<span class="sk" style="height:10px;width:66%;border-radius:999px"></span></span>
  <span class="sk" style="height:20px;width:64px;border-radius:8px"></span></div>`

function unavailableRows() {
  if (state.loading) return ''
  return (state.quote?.unavailable ?? [])
    .map(
      (u) => `<div class="off"><img src="${providerLogo(u.provider)}" alt="">
    <span class="t"><span><span class="nm">${esc(u.name)}</span><span class="pill small ${u.reason === 'halted' ? 'warning' : 'ink'}">${esc(u.label)}</span></span>
    <span class="msg">${esc(u.message)}</span></span></div>`,
    )
    .join('')
}

/** route-list.tsx's countdown ring until the next live refresh. */
const ring = () =>
  `<span class="ring">${state.updating ? 'Updating' : 'Live'}<svg viewBox="0 0 16 16" aria-hidden="true"><circle class="track" cx="8" cy="8" r="6" fill="none" stroke-width="2"/><circle class="left" cx="8" cy="8" r="6" fill="none" stroke-width="2" stroke-linecap="round"/></svg></span>`

/** swap-card.tsx Destination: where it lands, once a Bitcoin Cash wallet or address is known. */
function destinationChip() {
  const dest = destinationAddress()
  return dest ? `<span class="chip">${ICONS.wallet}${esc(short(dest))}</span>` : ''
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

function actionButton(route: CardRoute | null) {
  if (state.loading) return `<button class="btn xl secondary" disabled>${spinner}Finding routes…</button>`
  if (!route) return '<button class="btn xl secondary" disabled>No route right now</button>'
  // Never blocked here: the approval is also where another wallet, or sending it yourself, is chosen.
  return '<button class="btn xl secondary" id="go">Approve in your wallet<i class="dot"></i></button>'
}

/** asset-panel.tsx: what the paying wallet holds, and Max, once a wallet that pays is connected; red when short. */
function balanceChip() {
  const balance = payBalance()
  if (balance === undefined) return ''
  const max = payMax()
  const short = notEnough()
  return `<span class="bal${short ? ' short' : ''}"${short ? ` title="Not enough ${esc(assetOf(state.from).symbol)} in this wallet"` : ''}>${ICONS.wallet}<span class="mono">${esc(balanceText(balance))}</span>${max ? '<button class="max" id="max">Max</button>' : ''}</span>`
}

export function renderMain() {
  const pay = assetOf(state.from)
  const receive = assetOf(state.to)
  const route = selectedRoute()
  const out = route ? showAmount(route.amountOut, route.unit) : ''
  const routes = state.quote?.routes ?? []
  const anyRoute = routes.length || state.quote?.unavailable.length
  const received = state.loading
    ? '<span class="sk" style="height:40px;width:11rem;border-radius:12px;margin:8px 0"></span>'
    : `<span class="amount text-amount ${amountClass(out)} ${out ? '' : 'zero'}" style="display:block">${esc(out || '0')}</span>`

  frame(`${resumeRow()}<div class="legs">
    <div class="panel"><div class="phead"><span class="label-mono">You pay</span>${balanceChip()}</div>
      <div class="prow"><input class="amount text-amount ${amountClass(state.amount)}" id="amount" inputmode="decimal" autocomplete="off" spellcheck="false" aria-label="Amount" value="${esc(state.amount)}" placeholder="0">
      <button class="token" id="payPill" aria-label="Choose what you pay with (now ${esc(pay.symbol)} on ${esc(chainName(pay.chain))})">${onChain(pay.symbol, pay.chain)}<span class="sym">${esc(pay.symbol)}</span>${ICONS.chevronDown}</button></div>
      <div class="pfoot"><span class="usd">${route?.usdIn ? esc(route.usdIn) : ''}</span>${caption(pay.symbol, pay.chain)}</div></div>
    <div class="panel"><div class="phead"><span class="label-mono">You receive</span>${destinationChip()}</div>
      <div class="prow"><span style="flex:1;min-width:0">${received}</span>
      <button class="token" id="recvPill" aria-label="Choose what you receive (now ${esc(receive.symbol)} on ${esc(chainName(receive.chain))})">${onChain(receive.symbol, receive.chain)}<span class="sym">${esc(receive.symbol)}</span>${ICONS.chevronDown}</button></div>
      <div class="pfoot"><span class="usd">${!state.loading && route?.usdOut ? esc(route.usdOut) : ''}</span>${caption(receive.symbol, receive.chain)}</div></div>
    <button class="flip" id="flip" aria-label="Swap the sides: pay with ${esc(receive.symbol)}, receive ${esc(pay.symbol)}">${ICONS.flipH}</button>
  </div>
  <section class="routes" aria-label="Routes">
    <div class="rhead"><span class="l"><span class="label-mono">/ Routes</span><button class="how" id="how">How they're ranked ↗</button></span>${!state.loading && anyRoute ? ring() : ''}</div>
    ${routes.length ? `<div class="rlist${state.updating ? ' updating' : ''}">${routes.map((r) => routeRow(r, r.provider === route?.provider)).join('')}</div>` : ''}
    ${state.loading ? PROVIDERS.map(pendingRow).join('') : ''}${unavailableRows()}
  </section>
  <div class="actions">${actionButton(route)}</div>`)
}
