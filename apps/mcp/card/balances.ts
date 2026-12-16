// What the paying wallet holds, as hashi.cash shows it beside "You pay" (asset-panel.tsx, use-balances.ts): the balance
// with 20%, 50% and Max, and "Not enough …" instead of going on. An EVM wallet is read on its networks through the
// card's own WalletConnect setup; the Bitcoin Cash wallet is paired on Hashi's server, which scans its coins.

import { formatUnits, parseUnits } from 'viem'
import { ALL_COINS } from '../../web/lib/coins'
import { isDollarCoin } from '../../web/lib/constants/assets'
import { BCH_SEND_FEE_SATS, NATIVE_FEE_HEADROOM } from '../../web/lib/constants/fees'
import { displayDecimals, formatShort, formatUsd, minimumToShow } from '../../web/lib/format'
import { chainName, coinOf, feeCoin } from './assets'
import { callCard } from './host'
import { assetOf, direction, evmHeld, flow, isBchKey, payByNow, selectedRoute, state } from './state'
import { render } from './views'

const wallet = () => import('./wallets/evm')
const SHARES = [20, 50]
const PRESET_DOLLARS = [10, 50, 100]

const decimalsOf = (key: string) => coinOf(key)?.decimals ?? 6

/**
 * What the connected wallets hold of a coin, once read: the EVM wallet for coins on its networks, the paired Bitcoin
 * Cash wallet for BCH, PUSD and MUSD. Undefined while that wallet isn't connected or hasn't answered.
 */
export function heldOf(key: string): bigint | undefined {
  const value = isBchKey(key)
    ? flow.bchSession && flow.bchBalances.owner === flow.bchSession.id
      ? flow.bchBalances.values[key]
      : undefined
    : evmHeld(key)
  return value === undefined ? undefined : BigInt(value)
}

/** The paying wallet's balance of what's paid, once read; undefined while no paying wallet is connected. */
export function payBalance(): bigint | undefined {
  return payByNow() === 'wallet' ? heldOf(state.from) : undefined
}

/** Paying with the network's own coin, which its fee is paid in too. */
const paysOwnCoin = () => {
  const asset = coinOf(state.from)?.asset
  return asset?.kind === 'coin' && asset.coin.address === null
}

/**
 * Max (use-swap.ts): the whole balance, except that a network's own coin keeps back its sending fee with room to spare,
 * on whichever route asks for more, and a BCH send keeps back its network fee, which the server works out from the
 * coins it spends (`BCHMax`). A server from before it did keeps back the flat estimate.
 */
function payMax(): bigint | undefined {
  const balance = payBalance()
  if (balance === undefined) return undefined
  if (paysOwnCoin()) {
    let dearest = 0n
    for (const { gasWei } of state.quote?.routes ?? []) {
      const fee = BigInt(gasWei ?? 0)
      if (fee > dearest) dearest = fee
    }
    if (dearest === 0n) return undefined
    const keep = dearest * NATIVE_FEE_HEADROOM
    return balance > keep ? balance - keep : 0n
  }
  if (state.from !== 'BCH') return balance
  const max = flow.bchBalances.values.BCHMax
  if (max !== undefined) return BigInt(max)
  return balance > BCH_SEND_FEE_SATS ? balance - BCH_SEND_FEE_SATS : 0n
}

/** Cut down to `places`, never rounded up, so an amount filled in is never more than the wallet holds. */
function cut(units: bigint, places: number) {
  const decimals = decimalsOf(state.from)
  const step = 10n ** BigInt(Math.max(0, decimals - places))
  return formatUnits(units >= step ? units - (units % step) : units, decimals)
}

/**
 * swap-card.tsx presetsFor: a fifth, half, all of what the wallet can pay. With no wallet and nothing typed yet, round
 * dollars, or that many dollars' worth of the coin at its live price.
 */
export function presets(): { label: string; amount: string }[] {
  const { symbol } = assetOf(state.from)
  const max = payMax()
  if (max !== undefined) {
    if (max === 0n) return []
    const places = isDollarCoin(symbol) ? 2 : 6
    return [
      ...SHARES.map((share) => ({ label: `${share}%`, amount: cut((max * BigInt(share)) / 100n, places) })),
      { label: 'Max', amount: cut(max, state.from === 'BCH' ? 8 : 6) },
    ]
  }
  if (state.amount || state.dollars) return []
  if (isDollarCoin(symbol)) return PRESET_DOLLARS.map((d) => ({ label: `$${d}`, amount: String(d) }))
  const price = state.quote?.prices?.[symbol]
  if (!price) return []
  const decimals = decimalsOf(state.from)
  return PRESET_DOLLARS.map((d) => ({
    label: `$${d}`,
    amount: formatUnits(
      minimumToShow(parseUnits((d / price).toFixed(decimals), decimals), decimals, symbol),
      decimals,
    ),
  }))
}

/** What the typed amount is worth at the live price, for while no route has said it. */
export function typedUsd(): string | null {
  const price = state.quote?.prices?.[assetOf(state.from).symbol]
  const amount = Number(state.amount)
  return price && amount > 0 ? formatUsd(price * amount) : null
}

/** A balance in about six figures, as hashi.cash shows it. */
export const balanceText = (balance: bigint, key = state.from) =>
  formatShort(balance, decimalsOf(key), displayDecimals(assetOf(key).symbol))

/** What's typed, in base units. */
function typed(): bigint {
  try {
    return parseUnits(state.amount || '0', decimalsOf(state.from))
  } catch {
    return 0n
  }
}

/**
 * The amount typed is more than the wallet can pay. Unknown balances never block. A network's own coin may go past Max,
 * down to its real fee (`shortOnGas`): Max only leaves room for a busy hour.
 */
export function notEnough(): boolean {
  const spendable = paysOwnCoin() ? payBalance() : payMax()
  return spendable !== undefined && typed() > spendable
}

/** The wallet can't pay the deposit's gas: the coin it's short of, and where. */
export function shortOnGas(): { symbol: string; chain: string } | undefined {
  const gasWei = selectedRoute()?.gasWei
  if (direction() === 'out' || payByNow() === 'send' || !gasWei) return undefined
  const { chain } = assetOf(state.from)
  const key = feeCoin(chain)
  const held = heldOf(key)
  if (held === undefined || held >= BigInt(gasWei) + (paysOwnCoin() ? typed() : 0n)) return undefined
  return { symbol: assetOf(key).symbol, chain: chainName(chain) }
}

/**
 * Reads every coin the EVM wallet holds, on all its networks (the pay panel shows one, the coin list all of them). The
 * wallet is taken before the read, so an answer for an account since replaced is dropped.
 */
async function readCoins() {
  const owner = flow.evm?.address
  if (!owner) return false
  const values = await (await wallet()).coinBalances(owner)
  if (flow.evm?.address !== owner) return false
  // A network that didn't answer this time keeps what it said last time.
  const kept = flow.evmBalances.owner === owner ? flow.evmBalances.values : {}
  const next = { ...kept, ...values }
  const changed = JSON.stringify(next) !== JSON.stringify(kept)
  flow.evmBalances = { owner, values: next }
  return changed
}

/** Asks Hashi's server what the paired Bitcoin Cash wallet holds: BCH, PUSD and MUSD in one scan. */
async function readBch() {
  const session = flow.bchSession
  if (!session) return false
  const values = await callCard<Record<string, string>>('bch_balance', { id: session.id })
  if (flow.bchSession?.id !== session.id) return false
  const changed = JSON.stringify(values) !== JSON.stringify(flow.bchBalances.values)
  flow.bchBalances = { owner: session.id, values }
  return changed
}

let reading = false
/** Asked again while a read was out (another coin picked, a wallet connected): one more read follows it. */
let again = false

/**
 * Reads the connected wallets again, both at once (the EVM wallet on its networks, the Bitcoin Cash wallet by Hashi's
 * scan); redraws only when something changed. Quiet on failure (the swap still works).
 */
export async function refreshBalances() {
  if (reading) {
    again = true
    return
  }
  reading = true
  try {
    do {
      again = false
      const reads = await Promise.all([
        flow.evm ? readCoins().catch(() => false) : false,
        flow.bchSession ? readBch().catch(() => false) : false,
      ])
      if (reads.some(Boolean)) render()
    } while (again)
  } finally {
    reading = false
  }
}

/** Every balance read so far, for the coin list (lib/coins heldCoins). */
export function heldNow() {
  const assets = new Map<string, bigint>()
  for (const { key } of ALL_COINS) {
    const held = heldOf(key)
    if (held !== undefined) assets.set(key, held)
  }
  return { assets }
}
