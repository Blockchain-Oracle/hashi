// What the paying wallet holds, as hashi.cash shows it above "You pay" (asset-panel.tsx, use-balances.ts): the
// balance with Max, and "Not enough …" instead of going on. A stablecoin wallet's balance is read on its chain through
// the card's own WalletConnect setup; the Bitcoin Cash wallet is paired on Hashi's server, which scans its coins.

import { formatUnits, parseUnits } from 'viem'
import { BCH_ASSETS, STABLES } from '../../web/lib/constants/assets'
import { CHAINS } from '../../web/lib/constants/chains'
import { BCH_SEND_FEE_SATS } from '../../web/lib/constants/fees'
import { formatAmount } from '../../web/lib/format'
import { callCard } from './host'
import { assetOf, direction, flow, payByNow, state } from './state'
import { render } from './views'

const wallet = () => import('./wallets/evm')

/** Decimals of an asset key: `USDC.base` (6; USDT on BNB Chain has 18), BCH (8), PUSD and MUSD (2). */
export function decimalsOf(key: string): number {
  if (key === 'BCH') return 8
  if (key === 'PUSD' || key === 'MUSD') return BCH_ASSETS[key].decimals
  const { symbol, chain } = assetOf(key)
  return STABLES.find((s) => s.symbol === symbol && s.chain === chain)?.decimals ?? 6
}

/** The paying wallet's balance of what's paid, once read; undefined while no paying wallet is connected. */
export function payBalance(): bigint | undefined {
  const held = (book: { owner: string; values: Record<string, string> }, owner: string | undefined) => {
    const value = owner && book.owner === owner ? book.values[state.from] : undefined
    return value === undefined ? undefined : BigInt(value)
  }
  if (direction() === 'out') return held(flow.bchBalances, flow.bchSession?.id)
  return payByNow() === 'wallet' ? held(flow.evmBalances, flow.evm?.address) : undefined
}

/** Max (use-swap.ts): the whole balance, except that a BCH send to a bridge keeps back its network fee. */
export function payMax(): bigint | undefined {
  const balance = payBalance()
  if (balance === undefined) return undefined
  if (state.from !== 'BCH') return balance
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

/** The balance as the pay panel shows it: 4 decimals for BCH, 2 for dollars. */
export const balanceText = (balance: bigint) => {
  const decimals = decimalsOf(state.from)
  return formatAmount(balance, decimals, decimals > 2 && state.from === 'BCH' ? 4 : 2)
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
 * Reads the stablecoin wallet's balance of the token it pays with, on that token's chain. The token and wallet are
 * taken before the read, so an answer that comes back after the person picked another token lands under its own.
 */
async function readStable() {
  const owner = flow.evm?.address
  const key = state.from
  const { symbol, chain } = assetOf(key)
  const stable = STABLES.find((s) => s.symbol === symbol && s.chain === chain)
  const chainInfo = CHAINS[chain as keyof typeof CHAINS] as { evmChainId?: number } | undefined
  if (!owner || !stable || !chainInfo?.evmChainId) return false
  const evm = await wallet()
  const balance = (
    await evm.tokenBalance(chainInfo.evmChainId, stable.address as `0x${string}`, owner)
  ).toString()
  // Another account connected meanwhile: this answer is the old one's.
  if (flow.evm?.address !== owner) return false
  const values = flow.evmBalances.owner === owner ? flow.evmBalances.values : {}
  const changed = values[key] !== balance
  flow.evmBalances = { owner, values: { ...values, [key]: balance } }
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

/** Reads the paying wallet's balance again; redraws only when it changed. Quiet on failure (the swap still works). */
export async function refreshBalances() {
  if (reading) {
    again = true
    return
  }
  reading = true
  try {
    do {
      again = false
      const out = direction() === 'out'
      const read =
        out && flow.bchSession
          ? readBch()
          : !out && flow.evm && payByNow() === 'wallet' && assetOf(state.from).chain !== 'solana'
            ? readStable()
            : Promise.resolve(false)
      if (await read.catch(() => false)) render()
    } while (again)
  } finally {
    reading = false
  }
}
