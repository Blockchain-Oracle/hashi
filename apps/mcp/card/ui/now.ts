// live-progress.tsx inside the card: while a bridge carries the swap, who has it, what it waits for, and the one
// number that moves. The server sends hashi.cash's own liveProgress (absolute times); the card draws it once and
// ticks the number, the caption and the bars every second without redrawing anything else.

import { clock, type LiveProgress, refundLine } from '../../../web/features/activity/progress'
import { session } from '../state'
import { chainLogo, esc, providerLogo } from './html'

/** The big number and its caption: the bridge's own countdown (counting up in amber past it), else blocks or waiting. */
function figures(p: LiveProgress, now: number) {
  if (p.countdown) {
    const left = p.countdown.exact ? Math.max(0, p.countdown.to - now) : p.countdown.to - now
    const over = left < 0
    return {
      big: `${over ? '+' : ''}${clock(Math.abs(left))}`,
      caption: over ? `over ${p.countdown.of}` : `left · ${p.countdown.of}`,
      over,
    }
  }
  if (p.blocks && p.blocks.have < p.blocks.need)
    return { big: clock(now - p.blocks.lastAt), caption: 'since the last block', over: false }
  if (p.since !== undefined) return { big: clock(now - p.since), caption: 'waiting', over: false }
  return undefined
}

/** How far the bridge's own estimate has run, 0–1 (only where it says when it began). */
function fill(p: LiveProgress, now: number) {
  const c = p.countdown
  if (c?.from === undefined) return undefined
  return Math.min(1, Math.max(0, (now - c.from) / (c.to - c.from)))
}

/** Block 1 … block N, then the bridge's swap (live-progress.tsx Pipeline); or one bar for the estimate alone. */
function track(p: LiveProgress, swapLabel: string, now: number) {
  const f = fill(p, now)
  if (p.blocks) {
    const { have, need } = p.blocks
    const swapping = have >= need
    const segment = (label: string, state: string, id = '') =>
      `<li data-state="${state}"><span class="seg">${id ? `<i id="${id}" style="width:${Math.round((f ?? 0) * 100)}%"></i>` : ''}</span><span class="label-mono">${esc(label)}</span></li>`
    const blocks = Array.from({ length: need }, (_, i) =>
      segment(`Block ${i + 1}`, i < have ? 'done' : i === have ? 'active' : 'pending'),
    )
    const swap = segment(
      swapLabel,
      swapping ? 'active' : 'pending',
      swapping && f !== undefined ? 'nowFill' : '',
    )
    return `<ol class="pipe" style="grid-template-columns:repeat(${need + 1},minmax(0,1fr))">${blocks.join('')}${swap}</ol>`
  }
  if (f === undefined) return ''
  return `<div class="bar"><i id="nowFill" style="width:${Math.round(f * 100)}%"></i></div>`
}

/** The panel, drawn with the tracker. */
export function nowPanel(
  p: LiveProgress,
  s: { provider: string; direction: string; pay: { symbol: string } },
) {
  const now = Date.now()
  const fig = figures(p, now)
  const who = p.who === 'bch' ? chainLogo('bch', 16) : `<img src="${providerLogo(p.who)}" alt="">`
  const provider = s.provider === 'near' ? 'NEAR Intents' : 'THORChain'
  const back = s.direction === 'out' ? 'your BCH' : `your ${s.pay.symbol}`
  const refund = p.refundAt
    ? `<p class="refund">${esc(refundLine(p, { provider, back }, new Date(p.refundAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })))}</p>`
    : ''
  return `<section class="now" aria-label="Now">
  <div class="nowhead"><span class="label-mono">${who}/ Now</span><span class="pulse" aria-hidden="true"><i></i></span></div>
  <div class="nowrow"><div class="nowtext" aria-live="polite"><p class="nowtitle">${esc(p.title)}</p><p class="nownote">${esc(p.note)}</p></div>
  ${fig ? `<div class="nowfig" role="timer" aria-live="off"><p class="nowbig${fig.over ? ' over' : ''}" id="nowBig">${esc(fig.big)}</p><p class="label-mono" id="nowCap">${esc(fig.caption)}</p></div>` : ''}</div>
  ${track(p, s.provider === 'near' ? 'NEAR swap' : `${provider} swap`, now)}${refund}</section>`
}

/** Each second: the number, its caption and the estimate's bar move; nothing else is redrawn. */
export function tickNow() {
  const p = session.swap?.progress
  const big = document.getElementById('nowBig')
  if (!p || !big) return
  const now = Date.now()
  const fig = figures(p, now)
  if (fig) {
    big.textContent = fig.big
    big.classList.toggle('over', fig.over)
    const cap = document.getElementById('nowCap')
    if (cap) cap.textContent = fig.caption
  }
  const bar = document.getElementById('nowFill')
  const f = fill(p, now)
  if (bar && f !== undefined) bar.style.width = `${Math.round(f * 100)}%`
}
