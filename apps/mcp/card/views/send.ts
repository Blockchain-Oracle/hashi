// send-panel.tsx inside the card: a swap the person pays themselves, laid out like a receive screen. The network,
// the time left at this price, the amount, the payment QR (coin, network and amount filled in), the address to check
// and copy, three short facts, and Hashi watching for the deposit.

import { formatUnits } from 'viem'
import { ICONS } from '../icons'
import { flow, session } from '../state'
import { backTo, cancelControl } from '../ui/controls'
import { chainLogo, esc, exactAmount, frame, minutesLeft, onChain, short } from '../ui/html'
import { brandQr } from '../ui/qr'
import { renderTrack } from './track'

/** Groups in a row of the address, at most: five of four characters fit a phone. */
const ROW_GROUPS = 5
/** An amount longer than this doesn't fit its own copy button. */
const LONG_AMOUNT = 10

/** send-panel.tsx addressRows: groups of four in even rows, `0x` kept with its first group. */
function addressGrid(address: string) {
  const hex = address.startsWith('0x')
  const groups = (hex ? address.slice(2) : address).match(/.{1,4}/g) ?? [address]
  if (hex) groups[0] = `0x${groups[0]}`
  const perRow = Math.ceil(groups.length / Math.ceil(groups.length / ROW_GROUPS))
  const last = groups.length - 1
  const cells = groups.map((g, i) => (i === 0 || i === last ? `<b>${esc(g)}</b>` : `<i>${esc(g)}</i>`))
  const rows: string[] = []
  for (let i = 0; i < cells.length; i += perRow)
    rows.push(`<span>${cells.slice(i, i + perRow).join('')}</span>`)
  return rows.join('')
}

const copyButton = (value: string, key: string, text: string, cls: string, label?: string) => {
  const copied = flow.copied === key
  return `<button class="pb ${cls}" data-copy="${esc(value)}" data-key="${key}"${label ? ` aria-label="${esc(label)}"` : ''}>${copied ? ICONS.tick : ICONS.copy}${copied ? 'Copied' : esc(text)}</button>`
}

export function renderSend() {
  const s = session.swap
  if (!s?.deposit) return renderTrack()
  const { address, deadline, link } = s.deposit
  const late = deadline !== undefined && Date.now() >= deadline
  const exact = formatUnits(BigInt(s.pay.amountBase), s.pay.decimals)
  const shown = exactAmount(exact)
  const least = s.pay.atLeast?.split(' ')[0] ?? shown
  const timer = deadline
    ? `<span class="timer${late ? ' late' : ''}" title="Time to send at this price">${ICONS.clock}<span id="timer">${late ? 'Time is up' : minutesLeft(deadline - Date.now())}</span></span>`
    : ''
  const watching = late
    ? 'Price expired. Start a new swap instead of sending.'
    : `<span class="ping" aria-hidden="true"><i></i><i></i></span>Watching for your ${esc(s.pay.symbol)}`

  frame(
    `<div class="shead">${backTo('track', "The swap's steps")}<div><h2 class="title">Send ${esc(shown)} ${esc(s.pay.symbol)}</h2><p class="sub">From an exchange or any wallet, on ${esc(s.pay.chainName)}.</p></div></div>
  <div class="sendp">
    <div class="sp-top"><span class="netpill">${chainLogo(s.pay.chain, 22)}${esc(s.pay.chainName)}</span>${timer}</div>
    <div class="sp-amt">${onChain(s.pay.symbol, s.pay.chain, 36)}<span class="text-amount fit">${esc(shown)}</span><span class="sym">${esc(s.pay.symbol)}</span></div>
    <div class="qrbox">${brandQr(link ?? address, `Pay ${shown} ${s.pay.symbol} on ${s.pay.chainName}`)}</div>
    <button class="addrgrid" data-copy="${esc(address)}" data-key="address" aria-label="Deposit address ${esc(address)}. Copy it">${addressGrid(address)}</button>
    <div class="sp-btns">${copyButton(address, 'address', 'Copy address', 'ink')}${copyButton(exact, 'amount', shown.length > LONG_AMOUNT ? 'Copy amount' : shown, 'soft', `Copy the amount, ${exact}`)}</div>
    <ul class="facts"><li class="warn">${ICONS.alert}${esc(s.pay.chainName)} only</li><li>Min <span class="mono">${esc(least)}</span></li>${s.addresses.stableSide ? `<li>${ICONS.refundArrow}Refund <span class="mono">${esc(short(s.addresses.stableSide))}</span></li>` : ''}</ul>
    <div class="watching${late ? ' late' : ''}">${watching}</div>
  </div>
  ${late ? '' : cancelControl(flow.confirmCancel)}`,
    { live: false },
  )
}
