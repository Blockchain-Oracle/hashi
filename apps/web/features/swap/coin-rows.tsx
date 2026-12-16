'use client'

import { ArrowDown01Icon, Tick02Icon } from '@hugeicons/core-free-icons'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { type ReactNode, useState } from 'react'
import { Icon } from '@/components/kit/icon'
import { AssetOnChain } from '@/components/kit/logos'
import type { AssetKey } from '@/features/wallets/use-balances'
import { CHAINS } from '@/lib/constants/chains'
import { displayDecimals, formatShort, formatUsd } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { Coin, HeldCoin } from './coin-list'

/** A coin as one row: the same in the coin window and in the wallet panel. */

export const ROW =
  'flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors hover:bg-muted focus-visible:bg-muted'

/** A coin on one network: its mark with the network's badge, and what is held of it. */
export function CoinRow({
  coin,
  held,
  price,
  current,
  named = coin.chain === 'bch',
  settle,
  onPick,
}: {
  coin: Coin
  held: bigint | undefined
  price: number | undefined
  current: boolean
  /** Says the coin's name under its symbol, where the network is already known; otherwise its network. */
  named?: boolean
  /** Its place in a list that settles in, row by row. */
  settle?: number | undefined
  onPick: (coin: Coin) => void
}) {
  const usd = held && price !== undefined ? (Number(held) / 10 ** coin.decimals) * price : undefined
  return (
    <li
      {...(settle === undefined
        ? {}
        : { className: 'animate-settle', style: { animationDelay: `${Math.min(settle, 8) * 28}ms` } })}
    >
      <button
        type="button"
        onClick={() => onPick(coin)}
        aria-current={current}
        className={cn(ROW, current && 'bg-muted')}
      >
        <AssetOnChain asset={coin.symbol} chain={coin.chain} size={36} />
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 font-medium">
            {coin.symbol}
            {current ? <Icon icon={Tick02Icon} className="text-primary" /> : null}
          </span>
          <span className="block truncate text-muted-foreground text-sm">
            {named ? coin.name : CHAINS[coin.chain].name}
          </span>
        </span>
        {held ? <Amount coin={coin} balance={held} usd={usd} /> : null}
      </button>
    </li>
  )
}

export function HeldRow({
  held,
  current,
  settle,
  onPick,
}: {
  held: HeldCoin
  current: boolean
  settle?: number
  onPick: (coin: Coin) => void
}) {
  const price =
    held.usd === undefined ? undefined : held.usd / (Number(held.balance) / 10 ** held.coin.decimals)
  return (
    <CoinRow
      coin={held.coin}
      held={held.balance}
      price={price}
      current={current}
      settle={settle}
      onPick={onPick}
    />
  )
}

/** Dollars first when there is a price, the coins under them. */
function Amount({ coin, balance, usd }: { coin: Coin; balance: bigint; usd: number | undefined }) {
  const amount = formatShort(balance, coin.decimals, displayDecimals(coin.symbol))
  return (
    <span className="shrink-0 text-right font-mono">
      <span className="block text-sm">{usd === undefined ? amount : formatUsd(usd)}</span>
      {usd === undefined ? null : <span className="block text-muted-foreground text-xs">{amount}</span>}
    </span>
  )
}

/** A part that opens in place under its row. */
export function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  const still = useReducedMotion()
  return (
    <AnimatePresence initial={false}>
      {open ? (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={still ? { duration: 0 } : { type: 'spring', bounce: 0, duration: 0.32 }}
          className="overflow-hidden"
        >
          {children}
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}

/** Balances under a dollar, folded into one line until asked for. */
export function SmallBalances({
  held,
  currentKey,
  onPick,
}: {
  held: HeldCoin[]
  currentKey: AssetKey
  onPick: (coin: Coin) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <li>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex min-h-11 w-full items-center gap-2 rounded-2xl px-3 text-muted-foreground text-sm transition-colors hover:text-foreground"
      >
        {held.length} small {held.length === 1 ? 'balance' : 'balances'}
        <Icon
          icon={ArrowDown01Icon}
          className={cn('transition-transform duration-200', open && 'rotate-180')}
        />
      </button>
      <Fold open={open}>
        <ul>
          {held.map((h) => (
            <HeldRow key={h.coin.key} held={h} current={h.coin.key === currentKey} onPick={onPick} />
          ))}
        </ul>
      </Fold>
    </li>
  )
}
