import { parseUnits } from 'viem'
import type { PillTone } from '@/components/kit/status-pill'
import { BCH_ASSETS, type BchAssetId, OUTSIDE_COINS, type OutsideSymbol } from '@/lib/constants/assets'
import type { ChainId } from '@/lib/constants/chains'
import { isTerminal, type SwapRecord } from '@/lib/engine/swap'
import { PROVIDERS } from '@/lib/engine/types'
import type { PublicCrossing, Side } from '@/lib/explorer/crossings.server'
import { standing } from './standing'
import { againQuery, paySide, receiveSide } from './steps'
import { statusPill } from './tracker'
import { ago } from './use-recheck'

/** One side of a swap in a list: its coin, its network, and its amount in base units once known. */
export interface EntrySide {
  symbol: OutsideSymbol | BchAssetId
  chain: ChainId
  decimals: number
  base?: bigint
}

/**
 * A swap as the lists show it, wherever it was started: in this browser (its own record, which can be reopened and
 * carried on) or on another device (read from the bridge's records by the connected wallets' addresses).
 */
export interface Entry {
  key: string
  at: number
  state: 'active' | 'completed' | 'problem'
  pay: EntrySide
  receive: EntrySide
  /** The amount received is still the quote's. */
  estimated: boolean
  /** Where it stands, in a few words. */
  stands: { text: string; tone: string }
  pill: { tone: PillTone; label: string }
  carrier: string
  href: string
  /** The same swap again, as a link's query; only once it is over. */
  again?: string
}

export function entryOfRecord(record: SwapRecord, now: number): Entry {
  const over = isTerminal(record)
  const out = record.receivedAmount ?? record.quoted?.amountOut
  return {
    key: record.id,
    at: record.createdAt,
    state: !over ? 'active' : record.status === 'completed' ? 'completed' : 'problem',
    pay: { ...paySide(record), base: BigInt(record.amountIn) },
    receive: { ...receiveSide(record), ...(out ? { base: BigInt(out) } : {}) },
    estimated: !record.receivedAmount,
    stands: standing(record, now),
    pill: statusPill(record),
    carrier: PROVIDERS[record.provider].name,
    href: `/activity/${record.id}`,
    ...(over ? { again: againQuery(record) } : {}),
  }
}

function sideOf({ asset, chain, amount }: Side): EntrySide {
  const symbol = asset as OutsideSymbol | BchAssetId
  const decimals =
    chain === 'bch'
      ? BCH_ASSETS[symbol as BchAssetId].decimals
      : (OUTSIDE_COINS.find((c) => c.symbol === symbol && c.chain === chain)?.decimals ?? 8)
  return { symbol, chain, decimals, ...(amount ? { base: parseUnits(amount, decimals) } : {}) }
}

const CROSSING: Record<
  PublicCrossing['status'],
  { state: Entry['state']; tone: PillTone; label: string; text: string }
> = {
  pending: { state: 'active', tone: 'pending', label: 'On its way', text: 'text-primary' },
  done: { state: 'completed', tone: 'success', label: 'Completed', text: 'text-(--success)' },
  refunded: { state: 'problem', tone: 'warning', label: 'Refunded', text: 'text-muted-foreground' },
  failed: { state: 'problem', tone: 'error', label: 'Failed', text: 'text-muted-foreground' },
}

export function entryOfCrossing(crossing: PublicCrossing, now: number): Entry {
  const { state, tone, label, text } = CROSSING[crossing.status]
  const [pay, receive] = [sideOf(crossing.pay), sideOf(crossing.get)]
  const coin = (side: EntrySide) => (side.chain === 'bch' ? side.symbol : `${side.symbol}.${side.chain}`)
  const again = new URLSearchParams({
    from: coin(pay),
    to: coin(receive),
    ...(crossing.pay.amount ? { amount: crossing.pay.amount } : {}),
  })
  return {
    key: crossing.id,
    at: crossing.at,
    state,
    pay,
    receive,
    estimated: false,
    stands: { text: `${label} · ${ago(crossing.at, now)}`, tone: text },
    pill: { tone, label },
    carrier: 'NEAR Intents',
    href: `/explorer?q=${encodeURIComponent(crossing.id)}`,
    ...(state === 'active' ? {} : { again: again.toString() }),
  }
}
