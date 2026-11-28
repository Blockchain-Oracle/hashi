// Small pieces every view draws with: escaping, number and address formats, logos, the spinner, and the card frame.

import { ASSET_LOGO, CHAIN_LOGO } from '../assets'
import { logo, SERVER } from '../config'
import { ICONS } from '../icons'
import { fitAmounts } from './fit'

export const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)

export const spinner = `<span class="spin" style="display:inline-flex">${ICONS.spinner}</span>`

export const providerLogo = (provider: string) => logo(provider === 'near' ? 'near.svg' : 'thorchain.svg')
export const chainLogo = (chain: string) => logo(CHAIN_LOGO[chain] ?? 'bitcoincash.svg')

/** components/kit/logos.tsx AssetOnChain: the asset, its chain badged at the lower right (46% of the size). */
export function onChain(asset: string, chain: string, size = 30) {
  const badge = Math.round(size * 0.46)
  return `<span class="onchain" style="width:${size}px;height:${size}px"><img src="${logo(ASSET_LOGO[asset] ?? 'usdc.svg')}" width="${size}" height="${size}" alt=""><span class="badge" style="width:${badge}px;height:${badge}px"><img src="${chainLogo(chain)}" alt=""></span></span>`
}

/** lib/format shortAddress: the address without its prefix, its start and its end. */
export function short(address: string, head = 4, tail = 4) {
  const bare = address.includes(':') ? (address.split(':')[1] ?? address) : address
  const start = bare.startsWith('0x') ? head + 2 : head
  return bare.length <= start + tail + 1 ? bare : `${bare.slice(0, start)}…${bare.slice(-tail)}`
}

/** asset-panel.tsx NumberFlow format: up to the asset's decimals, at least two (dollars always show cents). */
export function showAmount(value: string, unit: string) {
  const n = Number(value.replace(/,/g, ''))
  return n.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: unit === 'BCH' ? 8 : 2,
  })
}

/** asset-panel.tsx: long amounts step down a size so they never overflow the panel. */
export const amountClass = (text: string) => (text.length > 9 ? 's' : text.length > 6 ? 'm' : '')

/** A clock time in the person's own timezone. */
export const localTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

export function minutesLeft(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * The card (swap-card.tsx, framed in vermilion as on the banner) and its header, with the swap's settings gear on the
 * swap. A re-render keeps the field being typed in focused, caret and all, so a live quote never interrupts typing.
 */
export function frame(body: string, { live = true, settings = false } = {}) {
  const root = document.getElementById('root') as HTMLElement
  const active = document.activeElement as HTMLInputElement | null
  const keepId = active?.tagName === 'INPUT' ? active.id : ''
  const caret = keepId ? [active?.selectionStart ?? null, active?.selectionEnd ?? null] : null
  root.innerHTML = `<article class="card">
  <header class="top"><img class="app" src="${SERVER}/icon.png" alt=""><span class="brand">Hashi</span><span class="label-mono">hashi.cash</span>
  ${live ? '<span class="live-quote"><i></i>Live quote</span>' : ''}${settings ? `<button class="gear" id="settings" aria-label="Swap settings">${ICONS.settings}</button>` : ''}</header>${body}</article>`
  fitAmounts(root)
  if (!keepId) return
  const input = document.getElementById(keepId) as HTMLInputElement | null
  input?.focus()
  if (input && caret?.[0] != null) input.setSelectionRange(caret[0], caret[1] ?? caret[0])
}
