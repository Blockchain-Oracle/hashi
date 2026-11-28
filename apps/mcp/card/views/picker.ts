// token-picker.tsx inside the card: search by name, symbol or chain, filter by chain, quick picks, and every asset on
// both sides, with what the connected wallets hold, largest first. Picking a stablecoin against a stablecoin (or
// Bitcoin Cash against Bitcoin Cash) turns the other side over, and the footer says so first.

import { formatUsd } from '../../../web/lib/format'
import { ASSETS, assetLine, CHAIN_FILTERS, chainName, QUICK_PICKS } from '../assets'
import { balanceText, decimalsOf, heldOf } from '../balances'
import { ICONS } from '../icons'
import { assetOf, state } from '../state'
import { backTo } from '../ui/controls'
import { chainLogo, esc, frame, onChain } from '../ui/html'

interface Match {
  key: string
  balance: bigint | undefined
  usd: number | undefined
}

/** What a balance is worth in dollars, at the quote's live price (BCH, USDC, USDT); PUSD and MUSD are dollars already. */
function usdOf(key: string, balance: bigint | undefined) {
  const price = state.quote?.prices?.[assetOf(key).symbol]
  return balance && price !== undefined ? (Number(balance) / 10 ** decimalsOf(key)) * price : undefined
}

/**
 * The assets that match what is typed and the chain chosen, sorted as hashi.cash sorts them: the side's own kind
 * first, then what the wallets hold, largest first (dollar tokens by face value when no price is at hand).
 */
function matches(side: 'pay' | 'receive'): Match[] {
  const current = assetOf(side === 'pay' ? state.from : state.to).kind
  const words = state.pickQuery.toLowerCase().split(/\s+/).filter(Boolean)
  return ASSETS.filter((key) => {
    const { symbol, chain } = assetOf(key)
    if (state.pickChain && chain !== state.pickChain) return false
    const text = `${symbol} ${assetLine(symbol, chain)} ${chainName(chain)}`.toLowerCase()
    return words.every((w) => text.includes(w))
  })
    .map((key, order) => {
      const balance = heldOf(key)
      const usd = usdOf(key, balance)
      const rank = usd ?? (balance ? Number(balance) / 10 ** decimalsOf(key) : 0)
      return { key, balance, usd, order, rank }
    })
    .sort(
      (a, b) =>
        Number(assetOf(b.key).kind === current) - Number(assetOf(a.key).kind === current) ||
        b.rank - a.rank ||
        a.order - b.order,
    )
}

function row({ key, balance, usd }: Match, current: boolean, side: 'pay' | 'receive') {
  const { symbol, chain } = assetOf(key)
  const held = balance
    ? `<span class="held"><b>${esc(balanceText(balance, key))}</b>${usd !== undefined ? `<span>${esc(formatUsd(usd))}</span>` : ''}</span>`
    : ''
  return `<button class="opt" data-pick="${side}" data-key="${esc(key)}" aria-current="${current}">${onChain(symbol, chain, 36)}
    <span class="t"><span class="s">${esc(symbol)}${current ? ICONS.tick : ''}</span><span class="d">${esc(assetLine(symbol, chain))}</span></span>${held}</button>`
}

export function renderPicker(side: 'pay' | 'receive') {
  const currentKey = side === 'pay' ? state.from : state.to
  const otherKey = side === 'pay' ? state.to : state.from
  const results = matches(side)
  const chips = [
    `<button class="chip-btn all" data-pickchain="" aria-pressed="${!state.pickChain}">All</button>`,
    ...CHAIN_FILTERS.map(
      (chain) =>
        `<button class="chip-btn" data-pickchain="${chain}" aria-pressed="${state.pickChain === chain}" aria-label="Only ${esc(chainName(chain))}" title="${esc(chainName(chain))}"><img src="${chainLogo(chain)}" alt=""></button>`,
    ),
  ].join('')
  const quick =
    !state.pickQuery && !state.pickChain
      ? `<div class="quick">${QUICK_PICKS.map((key) => {
          const { symbol, chain } = assetOf(key)
          return `<button class="qp${key === currentKey ? ' on' : ''}" data-pick="${side}" data-key="${key}">${onChain(symbol, chain, 22)}<b>${esc(symbol)}</b><span>${esc(chainName(chain))}</span></button>`
        }).join('')}</div>`
      : ''
  const list = results.length
    ? results.map((m) => row(m, m.key === currentKey, side)).join('')
    : '<p class="none">No token by that name. Hashi moves USDC and USDT, PUSD, MUSD and BCH.</p>'
  const footer =
    assetOf(otherKey).kind === 'stable'
      ? 'Pick a stablecoin here and the other side becomes Bitcoin Cash.'
      : 'Pick BCH, PUSD or MUSD here and the other side becomes a stablecoin.'

  frame(`<div class="shead">${backTo('main')}<h2 class="title">${side === 'pay' ? 'You pay with' : 'You receive'}</h2></div>
  <div class="picker">
    <label class="search">${ICONS.search}<input id="pickSearch" value="${esc(state.pickQuery)}" placeholder="Search a token or chain" aria-label="Search a token or chain" autocomplete="off" spellcheck="false"></label>
    <div class="chips" role="group" aria-label="Chain">${chips}</div>
    ${quick}
  </div>
  <div class="list">${list}</div>
  <p class="pick-note">${footer}</p>`)
}
