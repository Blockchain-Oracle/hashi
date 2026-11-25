// Controls shared by the approval screens, each ported from (or drawn in the style of) a hashi.cash component.

import { logo } from '../config'
import { ICONS } from '../icons'
import { esc, onChain } from './html'

/** How many questions the approval asks before the review: where it lands, how you pay, review. */
const STEPS = 3

/** A screen's head: back, the question, one line under it, and where this is among the steps. */
export function stepHead(back: string, title: string, sub = '', step?: number) {
  return `<div class="shead">${backTo(back)}<div class="grow"><h2 class="title">${esc(title)}</h2>${sub ? `<p class="sub">${esc(sub)}</p>` : ''}</div>
  ${step ? `<span class="steps" aria-label="Step ${step} of ${STEPS}">${Array.from({ length: STEPS }, (_, i) => `<i${i < step ? ' class="on"' : ''}></i>`).join('')}</span>` : ''}</div>`
}

/**
 * One answer to a screen's question, as a full-width row (token-picker.tsx's option, larger): an icon or logo, what
 * it is, a short line under it, the logos it covers, and a chevron.
 */
export function choice(o: {
  id: string
  icon: string
  title: string
  detail: string
  logos?: string[]
  off?: boolean
}) {
  const logos = o.logos?.length
    ? `<span class="logos">${o.logos.map((name) => `<img src="${logo(name)}" alt="">`).join('')}</span>`
    : ''
  return `<button class="choice" data-choose="${o.id}" ${o.off ? 'disabled' : ''}><span class="ci">${o.icon}</span>
    <span class="ct"><b>${esc(o.title)}</b><small>${esc(o.detail)}</small></span>${logos}<span class="cv">${ICONS.chevronRight}</span></button>`
}

/** pay-by.tsx Field: a plain label over a mono input. */
export const field = (id: string, label: string, value: string, placeholder: string) =>
  `<label class="field"><span>${esc(label)}</span><input id="${id}" placeholder="${esc(placeholder)}" value="${esc(value)}" autocomplete="off" spellcheck="false"></label>`

/** review-dialog.tsx Leg: the asset on its chain, the label, the amount, its dollars and where it is. */
export function leg(
  label: string,
  amount: string,
  asset: string,
  chain: string,
  usd: string | null,
  where: string,
) {
  return `<div class="leg">${onChain(asset, chain, 38)}<div class="lt"><p class="label-mono">${label}</p><p class="la text-amount">${esc(amount)} <span>${esc(asset)}</span></p></div>
  <div class="lr">${usd ? `<span class="mono">${esc(usd)}</span>` : ''}<p>${esc(where)}</p></div></div>`
}

/** Cancel for a swap nothing was sent to: a quiet link, then one question before it cancels. */
export function cancelControl(confirming: boolean) {
  if (!confirming) return '<div class="cancel"><button class="link" id="askCancel">Cancel swap</button></div>'
  return `<div class="cancel confirm" role="alert"><span>Cancel it? Send nothing to its address after.</span>
    <span class="cancel-btns"><button class="btn sm soft" id="keepSwap">Keep it</button><button class="btn sm danger" id="cancelSwap">Cancel swap</button></span></div>`
}

/** A back button to another view. */
export const backTo = (view: string, label = 'Back') =>
  `<button class="back" data-view="${view}" aria-label="${esc(label)}">${ICONS.back}</button>`
