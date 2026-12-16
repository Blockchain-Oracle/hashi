// Controls the card's screens share, each ported from (or drawn in the style of) a hashi.cash component.

import { ICONS } from '../icons'
import { esc, onChain } from './html'

/** A screen's head: back, the title, and one line under it. */
export function stepHead(back: string, title: string, sub = '') {
  return `<div class="shead">${backTo(back)}<div class="grow"><h2 class="title">${esc(title)}</h2>${sub ? `<p class="sub">${esc(sub)}</p>` : ''}</div></div>`
}

/** pay-by.tsx Field: a plain label over a mono input, and a line under it when there is something to say. */
export const field = (
  id: string,
  label: string,
  value: string,
  placeholder: string,
  note?: { text: string; bad?: boolean } | undefined,
) =>
  `<label class="field"><span>${esc(label)}</span><input id="${id}" placeholder="${esc(placeholder)}" value="${esc(value)}" autocomplete="off" autocapitalize="off" spellcheck="false"></label>${note ? `<p class="note${note.bad ? ' bad' : ''}">${esc(note.text)}</p>` : ''}`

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
