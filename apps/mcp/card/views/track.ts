// tracker.tsx + step-timeline.tsx inside the card: the swap's steps across both chains (candy nodes, the green line
// filling down, each step's chain and transaction), what the wallet is being asked, and what to do if it said no.

import { ICONS } from '../icons'
import { payAttempt, pendingDeposit } from '../memory'
import { type Busy, flow, session } from '../state'
import type { Step, SwapView } from '../types'
import { cancelControl } from '../ui/controls'
import { chainLogo, esc, frame, localTime, spinner } from '../ui/html'
import { nowPanel } from '../ui/now'

const ASKING: Record<Exclude<Busy, '' | 'starting'>, (s: SwapView) => string> = {
  switch: (s) => `Switch to ${s.pay.chainName} in your wallet`,
  wallet: (s) => `Approve sending ${s.pay.amount} in your wallet`,
  approve: (s) =>
    `Let THORChain move your ${s.pay.symbol}: approve in your wallet if it asks, then wait for a block`,
  deposit: () => 'Approve the THORChain deposit in your wallet',
  sign: (s) => `Sign for ${s.pay.amount} in your wallet; Hashi pays the gas`,
  relay: () => 'Hashi is sending your signed transfer…',
  report: () => 'Telling Hashi about your deposit…',
}

/** A step's time in the person's own timezone (the server labels times in its own). */
const stepTime = (step: Step) => (step.atIso ? localTime(step.atIso) : step.at)

function stepRow(step: Step, i: number, last: boolean) {
  const mark =
    step.state === 'done'
      ? ICONS.tick
      : step.state === 'failed'
        ? ICONS.alert
        : `<span class="mono">${i + 1}</span>`
  const time = stepTime(step)
  return `<li class="tl" data-state="${step.state}">${last ? '' : '<span class="line" aria-hidden="true"><i></i></span>'}
    <span class="node"><b>${mark}</b>${step.chain ? `<span class="tchain">${chainLogo(step.chain, 16)}</span>` : ''}</span>
    <div class="tt"><div class="t1row"><p class="t1">${esc(step.title)}</p>${time ? `<span class="at">${esc(time)}</span>` : ''}</div>
    ${step.detail ? `<p class="t2">${esc(step.detail)}</p>` : ''}${step.href && step.state !== 'pending' ? `<button class="tx" data-href="${esc(step.href)}">View transaction${ICONS.arrowUpRight}</button>` : ''}</div></li>`
}

function headline(s: SwapView) {
  if (s.done) return `${s.received ?? s.quoted?.amountOut ?? s.receive.symbol} arrived`
  if (s.cancelled) return 'Cancelled'
  if (s.returned) return 'Your BCH came back'
  if (s.stopped)
    return s.status === 'expired'
      ? 'The price ran out'
      : s.status === 'refunded'
        ? 'Refunded'
        : 'The swap stopped'
  if (s.status === 'quoted')
    return s.payBy === 'send'
      ? `Waiting for your ${s.pay.symbol}`
      : s.direction === 'out'
        ? 'Approve in your Bitcoin Cash wallet'
        : 'Approve in your wallet'
  if (s.progress?.trouble)
    return s.progress.trouble === 'price'
      ? 'Waiting for the price'
      : `Your ${s.direction === 'out' ? 'BCH' : s.pay.symbol} is coming back`
  return 'Swap in progress'
}

/** Before the swap is read: the card opened on a swap id (hashi_swap_status), or the id wasn't found. */
function renderLookup() {
  if (session.missing) {
    return frame(
      `<div class="shead"><span class="tstate bad">${ICONS.alert}</span><div><h2 class="title">No swap with that id</h2><p class="sub">Hashi keeps the swaps started from this card. Check the id and ask again.</p></div></div>
      <div class="actions"><button class="btn xl secondary" id="again">New swap</button></div>`,
      { live: false },
    )
  }
  const skeleton =
    '<li class="tl" data-state="pending"><span class="node"><b></b></span><div class="tt"><span class="sk" style="height:14px;width:60%;margin-top:6px"></span></div></li>'
  frame(
    `<div class="shead"><span class="tstate live">${spinner}</span><div><h2 class="title">Finding your swap…</h2></div></div>
    <ol class="timeline">${skeleton.repeat(4)}</ol>`,
    { live: false },
  )
}

/**
 * Out of Bitcoin Cash, the paired wallet is asked by Hashi's server: what it's asked now, its refusal (try again),
 * or prices that moved since the review (continue at the new price, or cancel), as hashi.cash asks.
 */
function bchWalletPanel(s: SwapView) {
  if (s.status !== 'quoted' || s.cancelled) return ''
  const ask = s.wallet
  // Reconnecting pairs the wallet again (a reopened card, a server restart, an expired pairing) and goes on paying.
  const connect = (text: string) =>
    `<button class="btn ${text.startsWith('Connect') ? 'lg primary wide' : 'sm soft'}" id="payBchWallet">${ICONS.wallet}${text}</button>`
  if (ask?.state === 'asking')
    return `<div class="ask" role="status">${spinner}<span>Approve in your Bitcoin Cash wallet</span></div>`
  if (ask?.state === 'moved')
    return `<div class="ask bad" role="alert"><span>${esc(ask.message)}</span><button class="btn sm secondary" id="acceptPrice">Continue at the new price</button></div>`
  if (ask?.state === 'failed')
    return `<div class="ask bad" role="alert"><span>${esc(ask.message)}</span><span class="ask-btns">${flow.bchSession ? '<button class="btn sm secondary" id="retryBch">Try again</button>' : ''}${connect('Pair again')}</span></div>`
  return `<div class="stack">${flow.bchSession ? '<button class="btn lg primary wide" id="retryBch">Pay from your Bitcoin Cash wallet</button>' : connect('Connect your Bitcoin Cash wallet to pay')}</div>`
}

/** The wallet's part while the deposit is due: what it's asked now, why it stopped, or a way to connect it again. */
function walletPanel(s: SwapView) {
  if (s.direction === 'out') return bchWalletPanel(s)
  const due = s.status === 'quoted' && s.payBy !== 'send'
  if (flow.busy && flow.busy !== 'starting')
    return `<div class="ask" role="status">${spinner}<span>${esc(ASKING[flow.busy](s))}</span></div>`
  const again =
    due && flow.evm
      ? flow.maybeSent
        ? '<span class="ask-btns"><button class="btn sm secondary" id="retry">Check again</button><button class="btn sm secondary" id="payAgain">It didn’t send: pay again</button></span>'
        : '<button class="btn sm secondary" id="retry">Try again</button>'
      : ''
  const failed = flow.error
    ? `<div class="ask bad" role="alert"><span>${esc(flow.error)}</span>${again}</div>`
    : ''
  if (!due || flow.evm) return failed
  const connect = `<button class="btn lg primary wide" id="payWallet">${ICONS.wallet}Connect your ${esc(s.pay.chainName)} wallet to pay</button>`
  return `${failed}<div class="stack">${connect}</div>`
}

export function renderTrack() {
  const s = session.swap
  if (!s) return renderLookup()
  const state = s.done ? 'ok' : s.cancelled ? 'off' : s.stopped ? 'bad' : 'live'
  const icon = s.done ? ICONS.done : s.stopped ? ICONS.alert : spinner
  const showSend =
    s.payBy === 'send' && s.status === 'quoted' && !s.cancelled
      ? `<div class="stack"><button class="btn lg secondary wide" data-view="send">${ICONS.qr}Show where to send</button></div>`
      : ''
  const finished = s.done || s.stopped
  // Cancel only while nothing can be on its way from this card: no wallet asked, no deposit it hasn't reported.
  const cancellable =
    s.status === 'quoted' &&
    !finished &&
    !flow.busy &&
    s.wallet?.state !== 'asking' &&
    Boolean(session.key) &&
    !pendingDeposit(s.id) &&
    !payAttempt(s.id)
  const returned = s.returned
    ? `<p class="safety">${ICONS.info}<span>Cauldron stayed under your floor, so your swap contract sent the BCH back to your wallet. Swap it into ${esc(s.to)} on hashi.cash in one approval.</span></p>
      <div class="stack"><button class="btn lg secondary wide" data-href="${esc(s.links.site)}">Swap the BCH into ${esc(s.to)}${ICONS.arrowUpRight}</button></div>`
    : ''
  frame(
    `<div class="shead"><span class="tstate ${state}">${icon}</span>
    <div><h2 class="title">${esc(headline(s))}</h2><p class="sub">${esc(s.pay.amount)} on ${esc(s.pay.chainName)} → ${esc(s.quoted?.amountOut ?? s.receive.symbol)} on ${esc(s.receive.chainName)}</p></div></div>
  ${walletPanel(s)}${showSend}${s.progress && !finished ? nowPanel(s.progress, s) : ''}
  ${s.cancelled ? '' : `<ol class="timeline">${s.steps.map((step, i) => stepRow(step, i, i === s.steps.length - 1)).join('')}</ol>`}
  ${s.note && !finished ? `<p class="safety">${ICONS.info}<span>${esc(s.note)}</span></p>` : ''}${returned}
  ${s.links.explorer ? `<div class="stack explorer"><button class="btn lg soft wide" data-href="${esc(s.links.explorer)}">See it on Hashi's explorer${ICONS.arrowUpRight}</button></div>` : ''}
  <div class="foot">${finished ? '<button class="btn lg secondary" id="again">New swap</button>' : ''}
    <p>${finished ? (s.cancelled ? 'Nothing was sent.' : `Swap <span class="mono">${esc(s.id.slice(0, 8))}</span>`) : 'You can close this chat: the swap keeps going. Ask about your Hashi swap to see it again.'}</p>
    ${cancellable ? cancelControl(flow.confirmCancel) : ''}</div>`,
    { live: false },
  )
}
