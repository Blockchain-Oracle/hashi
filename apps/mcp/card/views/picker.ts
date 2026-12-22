// token-picker.tsx inside the card: search, the networks, then what the paying wallets hold, the coins on Bitcoin Cash and
// every coin elsewhere once, its networks folded inside. One side of a swap is always on Bitcoin Cash: the line at the
// foot says what the other side becomes before a pick turns it over.

import {
  ALL_COINS,
  BCH_COINS,
  COIN_GROUPS,
  type Coin,
  type HeldCoin,
  heldCoins,
  searchCoins,
} from '../../../web/lib/coins'
import type { ChainId } from '../../../web/lib/constants/chains'
import { displayDecimals, formatShort, formatUsd } from '../../../web/lib/format'
import { chainName, NETWORKS } from '../assets'
import { heldNow, heldOf } from '../balances'
import { ICONS } from '../icons'
import { turnsInto } from '../pair'
import { assetOf, state } from '../state'
import { backTo } from '../ui/controls'
import { chainLogo, coinLogo, esc, frame, onChain } from '../ui/html'

type Side = 'pay' | 'receive'

/** Networks shown as marks on one line; the rest wait behind More, with their names. */
const SHOWN_NETWORKS = 5
/** The networks a folded coin shows as marks. */
const STACKED = 4

const unfolded = (id: string) => state.pickFolds.has(id)
/** A part that opens in place under its row, without drawing the card again (events.ts data-fold). */
const fold = (id: string, inside: string) =>
  `<div class="fold${unfolded(id) ? ' open' : ''}"><div>${inside}</div></div>`

const shortOf = (coin: Coin, units: bigint) => formatShort(units, coin.decimals, displayDecimals(coin.symbol))

/** A coin on one network: its mark, and what is held of it, dollars first. */
function coinRow(coin: Coin, side: Side, current: string, named = coin.chain === 'bch') {
  const held = heldOf(coin.key)
  const price = state.quote?.prices?.[coin.symbol]
  const worth = held && price !== undefined ? (Number(held) / 10 ** coin.decimals) * price : undefined
  const amounts = held
    ? `<span class="held"><b>${esc(worth === undefined ? shortOf(coin, held) : formatUsd(worth))}</b>${worth === undefined ? '' : `<span>${esc(shortOf(coin, held))}</span>`}</span>`
    : ''
  const on = coin.key === current
  return `<button class="opt" data-pick="${side}" data-key="${esc(coin.key)}" aria-current="${on}">${onChain(coin.symbol, coin.chain, 36)}
    <span class="t"><span class="s">${esc(coin.symbol)}${on ? ICONS.tick : ''}</span><span class="d">${esc(named ? coin.name : chainName(coin.chain))}</span></span>${amounts}</button>`
}

/** A coin that lives on several networks: one row, then a button per network. */
function groupRow(group: (typeof COIN_GROUPS)[number], side: Side, current: string) {
  const rest = group.coins.length - STACKED
  const marks = `${group.coins
    .slice(0, STACKED)
    .map((c) => chainLogo(c.chain, 18))
    .join('')}${rest > 0 ? `<span class="mono">+${rest}</span>` : ''}`
  const networks = group.coins
    .map((coin) => {
      const held = heldOf(coin.key)
      return `<button class="net-opt" data-pick="${side}" data-key="${esc(coin.key)}" aria-current="${coin.key === current}" aria-label="${esc(coin.symbol)} on ${esc(chainName(coin.chain))}">${chainLogo(coin.chain, 22)}<span class="nt"><span>${esc(chainName(coin.chain))}</span>${held ? `<span class="mono">${esc(shortOf(coin, held))}</span>` : ''}</span></button>`
    })
    .join('')
  return `<div><button class="opt" data-fold="${group.symbol}" aria-expanded="${unfolded(group.symbol)}">${coinLogo(group.symbol, 36)}
    <span class="t"><span class="s">${esc(group.symbol)}</span><span class="d">${esc(group.name)}</span></span><span class="marks" aria-hidden="true">${marks}</span><span class="chev">${ICONS.chevronDown}</span></button>
    ${fold(group.symbol, `<div class="nets">${networks}</div>`)}</div>`
}

const section = (title: string, rows: string) =>
  `<section><h3 class="label-mono">${title}</h3>${rows}</section>`

/** With nothing typed and no network picked: yours, then this side's own kind first. */
function everything(side: Side, current: string) {
  const row = (coin: Coin) => coinRow(coin, side, current)
  const rows = (held: HeldCoin[]) => held.map((h) => row(h.coin)).join('')
  // What you hold matters when you pay; what you receive starts from what there is.
  const { main, small } = side === 'pay' ? heldCoins(heldNow(), state.quote?.prices) : { main: [], small: [] }
  const crumbs = small.length
    ? `<div><button class="crumbs" data-fold="small" aria-expanded="${unfolded('small')}">${small.length} small ${small.length === 1 ? 'balance' : 'balances'}<span class="chev">${ICONS.chevronDown}</span></button>${fold('small', rows(small))}</div>`
    : ''
  const yours = main.length || small.length ? section('Yours', rows(main) + crumbs) : ''
  const home = section('On Bitcoin Cash', BCH_COINS.map(row).join(''))
  const elsewhere = section(
    'On other networks',
    COIN_GROUPS.map((group) => {
      const only = group.coins.length === 1 ? group.coins[0] : undefined
      return only ? row(only) : groupRow(group, side, current)
    }).join(''),
  )
  return yours + (assetOf(current).kind === 'bch' ? home + elsewhere : elsewhere + home)
}

/** The networks: the five most used as marks, and More for the rest with their names. */
function networks() {
  const chosen = state.pickChain
  const shown = NETWORKS.slice(0, SHOWN_NETWORKS)
  const hidden = chosen !== '' && !shown.includes(chosen as ChainId)
  const marks = shown
    .map(
      (chain, i) =>
        `<button class="chip-btn${i === shown.length - 1 ? ' last' : ''}" data-pickchain="${chain}" aria-pressed="${chosen === chain}" aria-label="Only ${esc(chainName(chain))}" title="${esc(chainName(chain))}">${chainLogo(chain, 22)}</button>`,
    )
    .join('')
  const rest = NETWORKS.slice(SHOWN_NETWORKS)
    .map(
      (chain) =>
        `<button class="net-opt filled" data-pickchain="${chain}" aria-pressed="${chosen === chain}">${chainLogo(chain, 22)}<span class="nt">${esc(chainName(chain))}</span></button>`,
    )
    .join('')
  return `<div role="group" aria-label="Networks"><div class="chips">
    <button class="chip-btn all" data-pickchain="" aria-pressed="${!chosen}">All</button>${marks}
    <button class="chip-btn more${hidden ? ' on' : ''}" data-fold="networks" aria-expanded="${unfolded('networks')}">${hidden ? chainLogo(chosen, 20) : 'More'}<span class="chev">${ICONS.chevronDown}</span></button></div>
    ${fold('networks', `<div class="nets more">${rest}</div>`)}</div>`
}

function results(side: Side, current: string) {
  const chain = (state.pickChain || null) as ChainId | null
  const found = searchCoins(state.pickQuery, chain)
  if (found.length) return found.map((coin) => coinRow(coin, side, current, chain !== null)).join('')
  return `<div class="none"><p>Hashi doesn’t carry “${esc(state.pickQuery.trim())}”${chain ? ` on ${esc(chainName(chain))}` : ''}.</p><button class="btn sm soft" id="everyCoin">Show every coin</button></div>`
}

/** Opens a side's coin list afresh, with the networks of the coin chosen now in sight. */
export function openedFor(side: Side) {
  const symbol = assetOf(side === 'pay' ? state.from : state.to).symbol
  return new Set(ALL_COINS.some((c) => c.symbol === symbol && c.chain !== 'bch') ? [symbol] : [])
}

export function renderPicker(side: Side) {
  const current = side === 'pay' ? state.from : state.to
  const other = side === 'pay' ? state.to : state.from
  const narrowed = state.pickQuery.trim() !== '' || state.pickChain !== ''
  const turned = assetOf(turnsInto(other))
  const becomes = `${side === 'pay' ? 'You receive' : 'You pay'} becomes ${turned.symbol}${turned.kind === 'outside' ? ` on ${chainName(turned.chain)}` : ''}`
  const picked = assetOf(other).kind === 'outside' ? 'a coin on another network' : 'a coin on Bitcoin Cash'

  frame(
    `<div class="shead">${backTo('main')}<h2 class="title">${side === 'pay' ? 'Pay with' : 'Receive'}</h2></div>
  <div class="picker">
    <label class="search">${ICONS.search}<input id="pickSearch" value="${esc(state.pickQuery)}" placeholder="Search coins and networks" aria-label="Search coins and networks" autocomplete="off" spellcheck="false"></label>
    ${networks()}
  </div>
  <div class="list" data-keep="${esc(`${side}:${state.pickChain}:${state.pickQuery}`)}">${narrowed ? results(side, current) : everything(side, current)}</div>
  <p class="pick-note">${esc(becomes)} if you pick ${picked}: one side of a Hashi swap is always on Bitcoin Cash.</p>`,
    { live: false },
  )
}
