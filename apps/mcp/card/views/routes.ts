// route-list.tsx: every route for the pair, best first, the ones that can't run and why, and the ring that counts down to
// the next live refresh.

import { logo } from '../config'
import { ICONS } from '../icons'
import { direction, payByNow, selectedRoute, state } from '../state'
import type { CardQuote, CardRoute } from '../types'
import { esc, providerLogo, showAmount } from '../ui/html'

const PROVIDERS = ['near', 'thorchain'] as const
const providerName = (p: string) => (p === 'near' ? 'NEAR Intents' : 'THORChain')

/**
 * Sent yourself (NEAR Intents only), the deposit is no approval in Hashi: only the Cauldron trade, if there is one, still
 * counts.
 */
function approvals(r: CardRoute) {
  if (direction() === 'out' || r.provider !== 'near' || payByNow() !== 'send') return r.approvals
  const left = Number.parseInt(r.approvals, 10) - 1
  return left > 0 ? `You send it · ${left} ${left === 1 ? 'approval' : 'approvals'}` : 'You send it'
}

function routeRow(r: CardRoute, chosen: boolean) {
  // Out of Bitcoin Cash with a token, Cauldron's sale comes before the bridge; into it, after.
  const legs = r.via ? (direction() === 'out' ? [r.via, r.name] : [r.name, r.via]) : [r.name]
  const name = legs
    .map((leg) => `<span class="${leg === r.name ? 'by' : 'muted via-name'}">${esc(leg)}</span>`)
    .join('<span class="muted via-name" aria-hidden="true">→</span>')
  const pills = `${r.best ? `<span class="pill vermilion">${ICONS.flash}<span>Best return</span></span>` : ''}${r.fastest ? `<span class="pill ink">${ICONS.clock}<span>Fastest</span></span>` : ''}`
  const meta = `<span>${ICONS.clock}${esc(r.eta)}</span>${r.fees ? `<span>${ICONS.gas}${esc(r.fees)}</span>` : ''}<span>${ICONS.signature}${esc(approvals(r))}</span>`
  return `<button class="route${r.best ? ' best' : ''}" data-route="${r.provider}" aria-pressed="${chosen}">
    <span class="rlogo"><img class="p" src="${providerLogo(r.provider)}" alt="">${r.via ? `<img class="c" src="${logo('cauldron.png')}" alt="">` : ''}</span>
    <span class="rtext"><span class="rname"><span class="nm">${name}</span>${pills}</span><span class="rmeta">${meta}</span></span>
    <span class="rout"><span class="n">${esc(showAmount(r.amountOut, r.unit))}</span><span class="u">${esc(r.unit)}</span></span></button>`
}

/** While a provider is asked: its logo, its name, and a skeleton where the amount will be. */
const pendingRow = (
  p: string,
) => `<div class="asking"><span class="rlogo"><img class="p" src="${providerLogo(p)}" alt=""></span>
  <span class="txt">Asking ${providerName(p)}…<span class="sk" style="height:10px;width:66%;border-radius:999px"></span></span>
  <span class="sk" style="height:20px;width:64px;border-radius:8px"></span></div>`

/** A route that can't run says why; one that finds the amount too small offers the least it takes. */
function offRow(u: CardQuote['unavailable'][number], symbol: string) {
  const use = u.minimum
    ? `<button class="use" data-use="${esc(u.minimum)}">Use ${esc(u.minimum)} ${esc(symbol)}</button>`
    : ''
  return `<div class="off${use ? ' least' : ''}"><img src="${providerLogo(u.provider)}" alt="">
    <span class="t"><span><span class="nm">${esc(u.name)}</span><span class="pill small ${u.reason === 'halted' ? 'warning' : 'ink'}">${esc(u.label)}</span></span>
    ${use ? '' : `<span class="msg">${esc(u.message)}</span>`}</span>${use}</div>`
}

/** The countdown ring until the next live refresh. */
const ring = () =>
  `<span class="ring">${state.updating ? 'Updating' : 'Live'}<svg viewBox="0 0 16 16" aria-hidden="true"><circle class="track" cx="8" cy="8" r="6" fill="none" stroke-width="2"/><circle class="left" cx="8" cy="8" r="6" fill="none" stroke-width="2" stroke-linecap="round"/></svg></span>`

export function routeList(symbol: string) {
  if (!state.loading && !(Number(state.amount) > 0)) return ''
  const routes = state.loading ? [] : (state.quote?.routes ?? [])
  const off = state.loading ? [] : (state.quote?.unavailable ?? [])
  const chosen = selectedRoute()?.provider
  return `<section class="routes" aria-label="Routes">
    <div class="rhead"><span class="l"><span class="label-mono">/ Routes</span><button class="how" id="how">How they're ranked ↗</button></span>${routes.length || off.length ? ring() : ''}</div>
    ${routes.length ? `<div class="rlist${state.updating ? ' updating' : ''}">${routes.map((r) => routeRow(r, r.provider === chosen)).join('')}</div>` : ''}
    ${state.loading ? PROVIDERS.map(pendingRow).join('') : ''}${off.map((u) => offRow(u, symbol)).join('')}
  </section>`
}
