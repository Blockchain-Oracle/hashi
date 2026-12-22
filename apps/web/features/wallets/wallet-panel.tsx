'use client'

import { Tabs } from '@base-ui/react/tabs'
import { Logout01Icon, PlusSignIcon } from '@hugeicons/core-free-icons'
import NumberFlow from '@number-flow/react'
import Link from 'next/link'
import { type ReactNode, useEffect, useState } from 'react'
import { CopyButton } from '@/components/kit/copy-button'
import { Icon } from '@/components/kit/icon'
import { ChainLogo } from '@/components/kit/logos'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { inProgress, useSwapRecords } from '@/features/activity/store'
import { SwapLine } from '@/features/activity/swap-line'
import { useHistory } from '@/features/activity/use-history'
import { useRecheck } from '@/features/activity/use-recheck'
import { useHeldPrices } from '@/features/market/use-market'
import { HeldRow, SmallBalances } from '@/features/swap/coin-rows'
import { useFillCard } from '@/features/swap/fill'
import { type Coin, heldCoins } from '@/lib/coins'
import { CHAINS, type ChainId, EXTERNAL_CHAIN_IDS, type WalletKind } from '@/lib/constants/chains'
import { shortAddress } from '@/lib/format'
import { cn } from '@/lib/utils'
import { useBchWallet } from './bch-wallet'
import { FAMILY, type WalletIdentity } from './identity'
import { useOutsideWallets } from './outside-wallets'
import { useBalances } from './use-balances'
import { WalletMark } from './wallet-mark'

/** Finished swaps shown here; the activity page has them all. */
const RECENT = 6

const EVM_NETWORKS = EXTERNAL_CHAIN_IDS.filter((id) => CHAINS[id].kind === 'evm').length

/** The kinds of wallet Hashi connects, each on its own. */
const FAMILIES: {
  kind: WalletKind | 'bch'
  chain: ChainId
  name: string
  short: string
  wallets: [string, string, string]
}[] = [
  {
    kind: 'evm',
    chain: 'ethereum',
    name: `Ethereum + ${EVM_NETWORKS - 1} more`,
    short: 'Ethereum, Base…',
    wallets: ['MetaMask', 'Rabby', 'Coinbase'],
  },
  {
    kind: 'solana',
    chain: 'solana',
    name: 'Solana',
    short: 'Solana',
    wallets: ['Phantom', 'Solflare', 'Backpack'],
  },
  {
    kind: 'bch',
    chain: 'bch',
    name: 'Bitcoin Cash',
    short: 'Bitcoin Cash',
    wallets: ['Selene', 'Paytaca', 'Cashonize'],
  },
  {
    kind: 'bitcoin',
    chain: 'bitcoin',
    name: 'Bitcoin',
    short: 'Bitcoin',
    wallets: ['Xverse', 'Leather', 'Phantom'],
  },
  {
    kind: 'tron',
    chain: 'tron',
    name: 'Tron',
    short: 'Tron',
    wallets: ['MetaMask', 'TronLink', 'OKX'],
  },
  {
    kind: 'ton',
    chain: 'ton',
    name: 'TON',
    short: 'TON',
    wallets: ['Tonkeeper', 'MyTonWallet', 'Walt'],
  },
]

/** The families one phone pairing covers: ending it ends them all. */
const SHARED: readonly (WalletKind | 'bch')[] = ['evm', 'solana', 'bitcoin']

/**
 * What you have and what you did, behind the wallet button: every connected wallet with the total on top, then the
 * coins (tap one to pay with it) and the swaps. One wallet per family, side by side; adding or dropping one leaves the
 * others alone.
 */
export function WalletPanel({ onLeave }: { onLeave: () => void }) {
  const outside = useOutsideWallets()
  const bch = useBchWallet()
  /** Empty while it is still coming back; undefined when there is none. */
  const addressOf = (kind: WalletKind | 'bch') =>
    kind === 'bch'
      ? bch.paired || bch.restoring
        ? (bch.receive?.token ?? '')
        : undefined
      : (outside.addresses[kind] ?? (outside.returning[kind] ? '' : undefined))
  const connected = FAMILIES.filter((f) => addressOf(f.kind) !== undefined)
  const missing = FAMILIES.filter((f) => addressOf(f.kind) === undefined)
  /** What else goes when a phone's pairing ends, in words. */
  const endsWith = (kind: WalletKind) => {
    if (!outside.identity[kind]?.phone || !SHARED.includes(kind)) return undefined
    const others = connected.filter((f) => f.kind !== kind && SHARED.includes(f.kind))
    return others.length
      ? others.map((f) => (f.kind === 'evm' ? 'Ethereum' : f.name)).join(' and ')
      : undefined
  }

  // A wallet's own window opens next: this one leaves first, or its focus trap would hold the other.
  const connect = (kind: WalletKind | 'bch') => {
    onLeave()
    if (kind === 'bch') bch.openConnect()
    else outside.connect(kind)
  }

  if (!connected.length)
    return (
      <div className="flex flex-col gap-1">
        {FAMILIES.map((family) => (
          <div key={family.kind} className="flex min-h-14 items-center gap-3 rounded-2xl px-2">
            <ChainLogo chain={family.chain} size={34} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-sm">{family.name}</span>
              <span className="block truncate text-muted-foreground text-xs">
                {family.wallets.slice(0, 2).join(', ')}
                <span className="max-[24rem]:hidden">, {family.wallets[2]}</span>
              </span>
            </span>
            <Button
              variant="soft"
              size="sm"
              disabled={family.kind !== 'bch' && !outside.enabled[family.kind]}
              onClick={() => connect(family.kind)}
              className="max-sm:h-10"
              aria-label={`Connect a ${family.name} wallet`}
            >
              Connect
            </Button>
          </div>
        ))}
      </div>
    )

  return (
    <div className="flex flex-col gap-3">
      <Total />
      <div className="flex flex-col rounded-[1.25rem] bg-muted p-1.5">
        {connected.map((family) =>
          family.kind === 'bch' ? (
            <BchLine key="bch" onPair={() => connect('bch')} />
          ) : (
            <WalletLine
              key={family.kind}
              chain={family.chain}
              identity={outside.identity[family.kind]}
              fallback={`${FAMILY[family.kind]} wallet`}
              address={addressOf(family.kind) ?? ''}
              // Reown ends every network at once for a phone-paired wallet: said before it happens.
              alsoEnds={endsWith(family.kind)}
              onDisconnect={() => outside.disconnect(family.kind as WalletKind)}
            />
          ),
        )}
        {missing.length ? (
          <div className="flex flex-wrap gap-1.5 p-1.5">
            {missing.map((family) => (
              <button
                key={family.kind}
                type="button"
                onClick={() => connect(family.kind)}
                aria-label={`Connect a ${family.name} wallet`}
                className="flex h-8 items-center gap-1.5 rounded-full bg-card pr-3 pl-2 font-medium text-xs shadow-card transition-colors hover:bg-background max-sm:h-10"
              >
                <Icon icon={PlusSignIcon} size={14} className="text-muted-foreground" />
                <ChainLogo chain={family.chain} size={16} />
                {family.short}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <Holdings onLeave={onLeave} />
    </div>
  )
}

/** Everything in every connected wallet, in dollars; it counts up as the panel opens. */
function Total() {
  const balances = useBalances()
  const prices = useHeldPrices()
  const { main, small } = heldCoins(balances, prices)
  const ready = prices !== undefined && !balances.reading
  const total = [...main, ...small].reduce((sum, h) => sum + (h.usd ?? 0), 0)
  const [shown, setShown] = useState(0)
  useEffect(() => {
    if (ready) setShown(total)
  }, [ready, total])
  return (
    <div className="flex h-12 items-center px-1.5">
      {ready ? (
        <NumberFlow
          locales="en-US"
          value={shown}
          format={{ style: 'currency', currency: 'USD', maximumFractionDigits: 2 }}
          className="text-amount text-[2.25rem] leading-none"
        />
      ) : (
        <Skeleton className="h-9 w-40 rounded-xl" />
      )}
    </div>
  )
}

function WalletLine({
  chain,
  identity,
  fallback,
  address,
  alsoEnds,
  onDisconnect,
}: {
  chain: ChainId
  identity: WalletIdentity | undefined
  fallback: string
  address: string
  alsoEnds?: string | undefined
  onDisconnect: () => void
}) {
  const [asking, setAsking] = useState(false)
  const name = identity?.name ?? fallback
  if (asking)
    return (
      <div className="flex min-h-12 items-center gap-2 px-2">
        <span className="min-w-0 flex-1 text-sm">This disconnects {alsoEnds} too.</span>
        <Button variant="ghost" size="xs" className="max-sm:h-10" onClick={() => setAsking(false)}>
          Keep
        </Button>
        <Button variant="soft" size="xs" className="max-sm:h-10" onClick={onDisconnect}>
          Disconnect
        </Button>
      </div>
    )
  if (!address)
    return (
      <Line
        mark={<WalletMark identity={identity} chain={chain} size={30} badge />}
        name={name}
        note={<Waiting>Reconnecting…</Waiting>}
      />
    )
  return (
    <Line
      mark={<WalletMark identity={identity} chain={chain} size={30} badge />}
      name={name}
      note={<span className="font-mono">{shortAddress(address, 6, 4)}</span>}
    >
      <CopyButton value={address} label={`Copy your ${name} address`} className={ACTION} />
      <Disconnect name={name} onClick={() => (alsoEnds ? setAsking(true) : onDisconnect())} />
    </Line>
  )
}

/** The Bitcoin Cash wallet, over WizardConnect: it can be coming back after a refresh, or have stopped answering. */
function BchLine({ onPair }: { onPair: () => void }) {
  const { wc, paired, restoring, answering, receive } = useBchWallet()
  const name = wc.walletName ?? 'Bitcoin Cash wallet'
  const silent = paired && !answering && !restoring
  const address = receive?.token
  return (
    <Line
      mark={
        <WalletMark
          identity={wc.walletIcon ? { name, icon: wc.walletIcon } : undefined}
          chain="bch"
          size={30}
        />
      }
      name={name}
      note={
        silent ? (
          <span className="text-(--warning)">Not answering. Open it, or pair again</span>
        ) : address ? (
          <span className="font-mono">{shortAddress(address, 6, 4)}</span>
        ) : (
          <Waiting>{restoring ? 'Reconnecting…' : 'Reading your wallet…'}</Waiting>
        )
      }
    >
      {silent ? (
        <Button variant="soft" size="xs" className="max-sm:h-10" onClick={onPair}>
          Pair again
        </Button>
      ) : address ? (
        <CopyButton value={address} label={`Copy your ${name} address`} className={ACTION} />
      ) : null}
      <Disconnect name={name} onClick={() => void wc.disconnect()} />
    </Line>
  )
}

function Waiting({ children }: { children: ReactNode }) {
  return (
    <span className="flex items-center gap-1.5">
      <Spinner className="size-3" />
      {children}
    </span>
  )
}

const ACTION = 'thumb-area size-8 hover:bg-card'

function Line({
  mark,
  name,
  note,
  children,
}: {
  mark: ReactNode
  name: string
  note: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="flex min-h-12 items-center gap-3 px-2">
      {mark}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-sm leading-tight">{name}</span>
        <span className="block truncate text-muted-foreground text-xs">{note}</span>
      </span>
      <span className="flex shrink-0 items-center gap-0.5">{children}</span>
    </div>
  )
}

function Disconnect({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Disconnect ${name}`}
      title="Disconnect"
      className={cn(
        'inline-flex items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground',
        ACTION,
      )}
    >
      <Icon icon={Logout01Icon} />
    </button>
  )
}

/** On a computer the lists scroll inside the panel; a phone's drawer scrolls as a whole, and keeps its height between tabs. */
const LIST =
  'max-sm:min-h-[46dvh] sm:-mr-2 outline-none sm:max-h-[min(23rem,42dvh)] sm:overflow-y-auto sm:overscroll-contain sm:pr-2 sm:[scrollbar-width:thin]'

function Holdings({ onLeave }: { onLeave: () => void }) {
  const [openedAt] = useState(() => Date.now())
  const running = useHistory(openedAt).entries.filter((e) => e.state === 'active')
  return (
    <Tabs.Root defaultValue={running.length ? 'activity' : 'coins'}>
      <Tabs.List className="relative z-0 grid grid-cols-2 rounded-full bg-muted p-1">
        {(
          [
            ['coins', 'Tokens', 0],
            ['activity', 'Activity', running.length],
          ] as const
        ).map(([id, label, count]) => (
          <Tabs.Tab
            key={id}
            value={id}
            className="flex h-9 items-center justify-center gap-1.5 rounded-full font-medium text-muted-foreground text-sm transition-colors hover:text-foreground data-active:text-foreground"
          >
            {label}
            {count ? (
              <span className="grid size-5 place-items-center rounded-full bg-primary font-mono text-[0.6875rem] text-white">
                {count}
              </span>
            ) : null}
          </Tabs.Tab>
        ))}
        <Tabs.Indicator className="-z-1 absolute top-1 left-0 h-9 w-(--active-tab-width) translate-x-(--active-tab-left) rounded-full bg-card shadow-card transition-[translate,width] duration-200 ease-out motion-reduce:transition-none" />
      </Tabs.List>
      <Tabs.Panel value="coins" className={cn('pt-2', LIST)}>
        <Coins onLeave={onLeave} />
      </Tabs.Panel>
      <Tabs.Panel value="activity" className={cn('pt-2', LIST)}>
        <Swaps onLeave={onLeave} />
      </Tabs.Panel>
    </Tabs.Root>
  )
}

function Coins({ onLeave }: { onLeave: () => void }) {
  const balances = useBalances()
  const prices = useHeldPrices()
  const fill = useFillCard()
  const { main, small } = heldCoins(balances, prices)
  const payWith = (coin: Coin) => {
    onLeave()
    fill({ pay: coin.asset })
  }
  if (!main.length && !small.length)
    return balances.reading ? (
      <div className="flex flex-col gap-1 px-3 py-1">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="my-1.5 h-9 rounded-xl" />
        ))}
      </div>
    ) : (
      <p className="px-3 py-8 text-center text-muted-foreground text-sm">No coins Hashi can swap yet.</p>
    )
  return (
    <ul>
      {main.map((held, i) => (
        <HeldRow key={held.coin.key} held={held} current={false} settle={i} onPick={payWith} />
      ))}
      {small.length ? <SmallBalances held={small} currentKey="" onPick={payWith} /> : null}
    </ul>
  )
}

function Swaps({ onLeave }: { onLeave: () => void }) {
  const records = useSwapRecords()
  useRecheck(records.data)
  const fill = useFillCard()
  const now = useSecond(inProgress(records.data).length > 0)
  const { entries, loading } = useHistory(now)
  const running = entries.filter((e) => e.state === 'active')
  const done = entries.filter((e) => e.state !== 'active').slice(0, RECENT)
  if (loading) return <Skeleton className="mx-3 my-2 h-12 rounded-xl" />
  if (!running.length && !done.length)
    return <p className="px-3 py-8 text-center text-muted-foreground text-sm">Your swaps show up here.</p>
  return (
    <>
      <ul>
        {[...running, ...done].map((entry) => (
          <SwapLine
            key={entry.key}
            entry={entry}
            onOpen={onLeave}
            onAgain={(query) => {
              onLeave()
              fill({ query })
            }}
          />
        ))}
      </ul>
      <Link
        href="/activity"
        onClick={onLeave}
        className="mt-1 flex min-h-11 items-center justify-center rounded-2xl font-medium text-muted-foreground text-sm transition-colors hover:text-foreground"
      >
        All activity
      </Link>
    </>
  )
}

/** The time, every second while something counts down. */
function useSecond(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  return now
}
