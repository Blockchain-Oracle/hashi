// What the paying wallet holds, as hashi.cash shows it above "You pay" (asset-panel.tsx, use-balances.ts): the
// balance with Max, and "Not enough …" instead of going on. A stablecoin wallet's balance is read on its chain through
// the card's own WalletConnect setup; the Bitcoin Cash wallet is paired on Hashi's server, which scans its coins.

import { formatUnits, parseUnits } from 'viem'
import { BCH_ASSETS, OUTSIDE_COINS } from '../../web/lib/constants/assets'
import { BCH_SEND_FEE_SATS } from '../../web/lib/constants/fees'
import { formatAmount } from '../../web/lib/format'
import { callCard } from './host'
import { assetOf, direction, flow, isBchKey, payByNow, state } from './state'
import { render } from './views'

const wallet = () => import('./wallets/evm')

/** Decimals of an asset key: `USDC.base` (6; USDT on BNB Chain has 18), BCH (8), PUSD and MUSD (2). */
export function decimalsOf(key: string): number {
  if (key === 'BCH') return 8
  if (key === 'PUSD' || key === 'MUSD') return BCH_ASSETS[key].decimals
  const { symbol, chain } = assetOf(key)
  return OUTSIDE_COINS.find((s) => s.symbol === symbol && s.chain === chain)?.decimals ?? 6
}

/**
 * What the connected wallets hold of an asset, once read: the stablecoin wallet for USDC and USDT, the paired Bitcoin
 * Cash wallet for BCH, PUSD and MUSD. Undefined while that wallet isn't connected or hasn't answered.
 */
export function heldOf(key: string): bigint | undefined {
  const [book, owner] = isBchKey(key)
    ? [flow.bchBalances, flow.bchSession?.id]
    : [flow.evmBalances, flow.evm?.address]
  const value = owner && book.owner === owner ? book.values[key] : undefined
  return value === undefined ? undefined : BigInt(value)
}

/** The paying wallet's balance of what's paid, once read; undefined while no paying wallet is connected. */
export function payBalance(): bigint | undefined {
  if (direction() === 'out') return heldOf(state.from)
  return payByNow() === 'wallet' ? heldOf(state.from) : undefined
}

/**
 * Max (use-swap.ts): the whole balance, except that a BCH send to a bridge keeps back its network fee, which the
 * server works out from the coins it spends (`BCHMax`). A server from before it did keeps back the flat estimate.
 */
export function payMax(): bigint | undefined {
  const balance = payBalance()
  if (balance === undefined) return undefined
  if (state.from !== 'BCH') return balance
  const max = flow.bchBalances.values.BCHMax
  if (max !== undefined) return BigInt(max)
  return balance > BCH_SEND_FEE_SATS ? balance - BCH_SEND_FEE_SATS : 0n
}

/**
 * Max as typed into the amount: rounded down to 6 decimals (8 for BCH), so the quote's round trip through a number
 * gives back exactly this text and it never exceeds the balance (USDT on BNB Chain has 18 decimals).
 */
export const maxText = () => {
  const max = payMax()
  if (max === undefined) return undefined
  const decimals = decimalsOf(state.from)
  const step = 10n ** BigInt(Math.max(0, decimals - (state.from === 'BCH' ? 8 : 6)))
  return formatUnits(max - (max % step), decimals)
}

/** A balance as hashi.cash shows it (asset-panel.tsx, token-picker.tsx): 4 places, 2 for PUSD and MUSD. */
export const balanceText = (balance: bigint, key = state.from) => {
  const decimals = decimalsOf(key)
  return formatAmount(balance, decimals, decimals > 2 ? 4 : 2)
}

/** The amount typed is more than the wallet can pay. Unknown balances never block. */
export function notEnough(): boolean {
  const max = payMax()
  if (max === undefined) return false
  try {
    return parseUnits(state.amount || '0', decimalsOf(state.from)) > max
  } catch {
    return false
  }
}

/**
 * Reads every USDC and USDT the stablecoin wallet holds, on all seven EVM chains (the pay panel shows one, the token
 * picker all of them). The wallet is taken before the read, so an answer for an account since replaced is dropped.
 */
async function readStables() {
  const owner = flow.evm?.address
  if (!owner) return false
  const values = await (await wallet()).tokenBalances(owner)
  if (flow.evm?.address !== owner) return false
  // A chain that didn't answer this time keeps what it said last time.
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
/** Asked again while a read was out (another token picked, a wallet connected): one more read follows it. */
let again = false

/**
 * Reads the connected wallets again, both at once (the stablecoin wallet on its chains, the Bitcoin Cash wallet by
 * Hashi's scan); redraws only when something changed. Quiet on failure (the swap still works).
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
        flow.evm ? readStables().catch(() => false) : false,
        flow.bchSession ? readBch().catch(() => false) : false,
      ])
      if (reads.some(Boolean)) render()
    } while (again)
  } finally {
    reading = false
  }
}
