// Small pieces every view draws with: escaping, number and address formats, logos, the spinner, and the card frame.

import { isDollarCoin } from '../../../web/lib/constants/assets'
import type { ChainId } from '../../../web/lib/constants/chains'
import { COIN_FILE, SAME_MARK } from '../../../web/lib/constants/marks'
import { displayDecimals, shortPlaces } from '../../../web/lib/format'
import { logo, SERVER } from '../config'
import { ICONS } from '../icons'
import { fitAmounts } from './fit'

export const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)

export const spinner = `<span class="spin" style="display:inline-flex">${ICONS.spinner}</span>`

export const providerLogo = (provider: string) => logo(provider === 'near' ? 'near.svg' : 'thorchain.svg')
/** components/kit/logos.tsx: every mark is a disc, but Base's, which is the blue square it uses itself. */
export const chainLogo = (chain: string, size: number) =>
  `<img class="net${chain === 'base' ? ' square' : ''}" src="${logo(`${chain}.svg`)}" width="${size}" height="${size}" alt="">`
export const coinLogo = (symbol: string, size: number) =>
  `<img class="coin" src="${logo(COIN_FILE[symbol as keyof typeof COIN_FILE] ?? 'bch.svg')}" width="${size}" height="${size}" alt="">`

/** logos.tsx AssetOnChain: the coin with its network badged on, unless it already wears that network's own mark. */
export function onChain(symbol: string, chain: string, size = 32) {
  if (SAME_MARK[chain as ChainId] === symbol) return coinLogo(symbol, size)
  const badge = Math.round(size * 0.44)
  return `<span class="onchain" style="width:${size}px;height:${size}px">${coinLogo(symbol, size)}<span class="badge${chain === 'base' ? ' square' : ''}">${chainLogo(chain, badge)}</span></span>`
}

/** lib/format shortAddress: the address without its prefix, its start and its end. */
export function short(address: string, head = 4, tail = 4) {
  const bare = address.includes(':') ? (address.split(':')[1] ?? address) : address
  const start = bare.startsWith('0x') ? head + 2 : head
  return bare.length <= start + tail + 1 ? bare : `${bare.slice(0, start)}…${bare.slice(-tail)}`
}

/** asset-panel.tsx: about six figures, cut and never rounded up, so it never promises more than arrives. */
export function showAmount(value: string, unit: string) {
  const n = Number(value.replace(/,/g, ''))
  const places = isDollarCoin(unit) ? 2 : shortPlaces(n, displayDecimals(unit))
  return n.toLocaleString('en-US', {
    minimumFractionDigits: Math.min(2, places),
    maximumFractionDigits: places,
    roundingMode: 'trunc',
  })
}

/** An amount to the last digit, for what is really paid: 1,234.50, 0.0123456. */
export function exactAmount(value: string) {
  const [whole = '0', fraction = ''] = value.replace(/,/g, '').split('.')
  return `${BigInt(whole || '0').toLocaleString('en-US')}.${fraction.padEnd(2, '0')}`
}

/** A clock time in the person's own timezone. */
export const localTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

export function minutesLeft(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * The card (swap-card.tsx, framed in vermilion as on the banner) and its header, with the swap's settings gear on the
 * swap. A re-render keeps the field being typed in focused, caret and all, and a list (data-keep) where it was scrolled,
 * so a live quote or a balance coming in never interrupts anyone.
 */
export function frame(body: string, { live = true, settings = false } = {}) {
  const root = document.getElementById('root') as HTMLElement
  const before = root.querySelector<HTMLElement>('[data-keep]')
  const scrolled = before && { list: before.dataset.keep, top: before.scrollTop }
  const active = document.activeElement as HTMLInputElement | null
  const keepId = active?.tagName === 'INPUT' ? active.id : ''
  const caret = keepId ? [active?.selectionStart ?? null, active?.selectionEnd ?? null] : null
  root.innerHTML = `<article class="card">
  <header class="top"><img class="app" src="${SERVER}/icon.png" alt=""><span class="brand">Hashi</span><span class="label-mono">hashi.cash</span>
  ${live ? '<span class="live-quote"><i></i>Live quote</span>' : ''}${settings ? `<button class="gear" id="settings" aria-label="Swap settings">${ICONS.settings}</button>` : ''}</header>${body}</article>`
  fitAmounts(root)
  const after = root.querySelector<HTMLElement>('[data-keep]')
  if (after && scrolled && scrolled.list === after.dataset.keep) after.scrollTop = scrolled.top
  if (!keepId) return
  const input = document.getElementById(keepId) as HTMLInputElement | null
  input?.focus()
  if (input && caret?.[0] != null) input.setSelectionRange(caret[0], caret[1] ?? caret[0])
}
