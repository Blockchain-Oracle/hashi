'use client'

import { ArrowDown01Icon, Cancel01Icon, Search01Icon } from '@hugeicons/core-free-icons'
import { memo, type ReactNode, useMemo, useRef, useState } from 'react'
import { Icon } from '@/components/kit/icon'
import { AssetLogo, ChainLogo } from '@/components/kit/logos'
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalPopup } from '@/components/kit/modal'
import type { Balances } from '@/features/wallets/use-balances'
import {
  ALL_COINS,
  type AssetKey,
  BCH_COINS,
  COIN_GROUPS,
  type Coin,
  heldCoins,
  type PickedAsset,
  searchCoins,
} from '@/lib/coins'
import type { BchAssetId } from '@/lib/constants/assets'
import { CHAINS, type ChainId, EXTERNAL_CHAIN_IDS } from '@/lib/constants/chains'
import type { UsdPrices } from '@/lib/engine/costs'
import { displayDecimals, formatShort } from '@/lib/format'
import { useIsPhone } from '@/lib/phone'
import { cn } from '@/lib/utils'
import { CoinRow, Fold, HeldRow, ROW, SmallBalances } from './coin-rows'
import type { Side } from './state'

const NETWORKS: ChainId[] = ['bch', ...EXTERNAL_CHAIN_IDS]
/** A phone's row shows these, then "More": nothing hides off the edge of the screen. */
const PHONE_NETWORKS = 5
/** How many network marks a coin's row stacks before it counts the rest. */
const STACKED = 4

/**
 * Choose a coin. What the connected wallets hold comes first, then each coin once with its networks inside; a network
 * (the list on the left, or the row on a phone) or the one search box narrows it. Every coin is listed on both sides
 * and the pick always stays put; the footer says up front when the other side has to change.
 */
export const TokenPicker = memo(function TokenPicker({
  open,
  onOpenChange,
  side,
  currentKey,
  other,
  fallback,
  onPick,
  balances,
  prices,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  side: Side
  currentKey: AssetKey
  /** What is on the other side, and the Bitcoin Cash asset that replaces it if both would be on other networks. */
  other: PickedAsset
  fallback: BchAssetId
  onPick: (asset: PickedAsset) => void
  balances: Balances
  prices: UsdPrices | undefined
}) {
  const phone = useIsPhone()
  const search = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [chain, setChain] = useState<ChainId | null>(null)

  const close = (next: boolean) => {
    onOpenChange(next)
    if (next) return
    setQuery('')
    setChain(null)
  }
  const pick = (coin: Coin) => {
    onPick(coin.asset)
    close(false)
  }

  const narrowed = query.trim() !== '' || chain !== null
  const results = useMemo(() => (narrowed ? searchCoins(query, chain) : []), [narrowed, query, chain])

  return (
    <Modal open={open} onOpenChange={close}>
      {/* One height, so the window stays put while a search shortens the list. */}
      <ModalPopup
        // Ready to type on a computer. A phone opens on the list: its keyboard would cover half of it.
        initialFocus={phone ? undefined : search}
        className="max-sm:h-[88dvh] sm:h-[min(41rem,88dvh)] sm:max-w-[46rem] sm:rounded-[1.75rem]"
      >
        <ModalHeader title={side === 'pay' ? 'Pay with' : 'Receive'} className="px-5 sm:px-6" />
        <div className="flex min-h-0 flex-auto">
          {phone ? null : <NetworkList chain={chain} onChain={setChain} />}
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex shrink-0 flex-col gap-3 px-5 pb-3 sm:px-4">
              <label className="flex h-12 items-center gap-2.5 rounded-2xl bg-muted px-4 focus-within:shadow-[inset_0_0_0_1.5px_var(--ring)]">
                <Icon icon={Search01Icon} className="text-muted-foreground" />
                <input
                  ref={search}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    const first = results[0]
                    if (e.key === 'Enter' && first) pick(first)
                  }}
                  placeholder="Search coins and networks"
                  aria-label="Search coins and networks"
                  spellCheck={false}
                  autoComplete="off"
                  className="w-full min-w-0 bg-transparent text-[0.9375rem] outline-none placeholder:text-muted-foreground pointer-coarse:text-base"
                />
                {query ? (
                  <button
                    type="button"
                    aria-label="Clear the search"
                    onClick={() => {
                      setQuery('')
                      search.current?.focus()
                    }}
                    className="thumb-area grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground hover:text-foreground"
                  >
                    <Icon icon={Cancel01Icon} size={16} />
                  </button>
                ) : null}
              </label>
              {phone ? <NetworkRow chain={chain} onChain={setChain} /> : null}
            </div>

            <ModalBody className="px-2 pb-3">
              {narrowed ? (
                results.length ? (
                  <ul>
                    {results.map((coin) => (
                      <CoinRow
                        key={coin.key}
                        coin={coin}
                        held={balances.assets.get(coin.key)}
                        price={prices?.[coin.symbol]}
                        current={coin.key === currentKey}
                        named={chain !== null}
                        onPick={pick}
                      />
                    ))}
                  </ul>
                ) : (
                  <NoMatch
                    query={query}
                    chain={chain}
                    onReset={() => {
                      setQuery('')
                      setChain(null)
                    }}
                  />
                )
              ) : (
                <Everything
                  side={side}
                  currentKey={currentKey}
                  balances={balances}
                  prices={prices}
                  onPick={pick}
                />
              )}
            </ModalBody>
          </div>
        </div>
        {other.kind === 'coin' ? (
          <ModalFooter className="px-5 py-3 text-muted-foreground text-xs leading-relaxed">
            {side === 'pay' ? 'You receive' : 'You pay'} becomes {fallback} if you pick a coin on another
            network: one side of a Hashi swap is always on Bitcoin Cash.
          </ModalFooter>
        ) : null}
      </ModalPopup>
    </Modal>
  )
})

/** With nothing typed and no network picked: yours, the coins on this side's home, then the rest. */
function Everything({
  side,
  currentKey,
  balances,
  prices,
  onPick,
}: {
  side: Side
  currentKey: AssetKey
  balances: Balances
  prices: UsdPrices | undefined
  onPick: (coin: Coin) => void
}) {
  // What you hold matters when you pay; what you receive starts from what there is.
  const held = useMemo(
    () => (side === 'pay' ? heldCoins(balances, prices) : { main: [], small: [] }),
    [side, balances, prices],
  )
  const current = ALL_COINS.find((c) => c.key === currentKey)
  const home = (
    <Section key="bch" title="On Bitcoin Cash">
      {BCH_COINS.map((coin) => (
        <CoinRow
          key={coin.key}
          coin={coin}
          held={balances.assets.get(coin.key)}
          price={prices?.[coin.symbol]}
          current={coin.key === currentKey}
          onPick={onPick}
        />
      ))}
    </Section>
  )
  const elsewhere = (
    <Section key="other" title="On other networks">
      {COIN_GROUPS.map((group) =>
        group.coins.length === 1 ? (
          group.coins.map((coin) => (
            <CoinRow
              key={coin.key}
              coin={coin}
              held={balances.assets.get(coin.key)}
              price={prices?.[coin.symbol]}
              current={coin.key === currentKey}
              onPick={onPick}
            />
          ))
        ) : (
          <GroupRow
            key={group.symbol}
            group={group}
            balances={balances}
            currentKey={currentKey}
            startOpen={current?.symbol === group.symbol}
            onPick={onPick}
          />
        ),
      )}
    </Section>
  )
  return (
    <>
      {held.main.length || held.small.length ? (
        <Section title="Yours">
          {held.main.map((h) => (
            <HeldRow key={h.coin.key} held={h} current={h.coin.key === currentKey} onPick={onPick} />
          ))}
          {held.small.length ? (
            <SmallBalances held={held.small} currentKey={currentKey} onPick={onPick} />
          ) : null}
        </Section>
      ) : null}
      {current?.chain === 'bch' ? [home, elsewhere] : [elsewhere, home]}
    </>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="pb-2">
      <h3 className="label-mono px-3 pt-2 pb-1.5">{title}</h3>
      <ul>{children}</ul>
    </section>
  )
}

/** A coin that lives on several networks: one row, then a button per network. */
function GroupRow({
  group,
  balances,
  currentKey,
  startOpen,
  onPick,
}: {
  group: (typeof COIN_GROUPS)[number]
  balances: Balances
  currentKey: AssetKey
  startOpen: boolean
  onPick: (coin: Coin) => void
}) {
  const [open, setOpen] = useState(startOpen)
  const rest = group.coins.length - STACKED
  return (
    <li>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className={ROW}>
        <AssetLogo asset={group.symbol} size={36} />
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{group.symbol}</span>
          <span className="block truncate text-muted-foreground text-sm">{group.name}</span>
        </span>
        <span aria-hidden className={cn('flex items-center gap-1 transition-opacity', open && 'opacity-0')}>
          {group.coins.slice(0, STACKED).map((coin) => (
            <ChainLogo key={coin.chain} chain={coin.chain} size={18} />
          ))}
          {rest > 0 ? <span className="font-mono text-muted-foreground text-xs">+{rest}</span> : null}
        </span>
        <span className="sr-only">On {group.coins.length} networks</span>
        <Icon
          icon={ArrowDown01Icon}
          className={cn('text-muted-foreground transition-transform duration-200', open && 'rotate-180')}
        />
      </button>
      <Fold open={open}>
        <div className="grid grid-cols-2 gap-1.5 px-3 pt-1 pb-3">
          {group.coins.map((coin) => {
            const held = balances.assets.get(coin.key)
            const current = coin.key === currentKey
            return (
              <button
                key={coin.key}
                type="button"
                onClick={() => onPick(coin)}
                aria-current={current}
                aria-label={`${coin.symbol} on ${CHAINS[coin.chain].name}`}
                className={cn(
                  'flex min-h-11 min-w-0 items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-sm ring-1 ring-border transition-[background-color,box-shadow] hover:bg-muted',
                  current && 'bg-muted shadow-[inset_0_0_0_1.5px_var(--foreground)] ring-transparent',
                )}
              >
                <ChainLogo chain={coin.chain} size={22} />
                {/* What is held stands under the network's name on a phone, where both do not fit on a line. */}
                <span className="flex min-w-0 flex-1 justify-between gap-x-2 max-sm:flex-col sm:items-center">
                  <span className="truncate font-medium">{CHAINS[coin.chain].name}</span>
                  {held ? (
                    <span className="shrink-0 font-mono text-muted-foreground text-xs">
                      {formatShort(held, coin.decimals, displayDecimals(coin.symbol))}
                    </span>
                  ) : null}
                </span>
              </button>
            )
          })}
        </div>
      </Fold>
    </li>
  )
}

/** The networks down the left of the window on a computer. */
function NetworkList({
  chain,
  onChain,
}: {
  chain: ChainId | null
  onChain: (chain: ChainId | null) => void
}) {
  return (
    <nav
      aria-label="Networks"
      className="mb-3 ml-3 flex w-[12.5rem] shrink-0 flex-col overflow-y-auto rounded-[1.25rem] bg-muted p-1.5 [scrollbar-width:none]"
    >
      <NetworkButton on={chain === null} onClick={() => onChain(null)}>
        <AllNetworks />
        All networks
      </NetworkButton>
      {NETWORKS.map((id) => (
        <NetworkButton key={id} on={chain === id} onClick={() => onChain(chain === id ? null : id)}>
          <ChainLogo chain={id} size={22} />
          {CHAINS[id].name}
        </NetworkButton>
      ))}
    </nav>
  )
}

function NetworkButton({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        'flex min-h-9 shrink-0 items-center gap-2.5 rounded-[0.9rem] px-2 text-left text-sm transition-[background-color,box-shadow]',
        on ? 'bg-card font-medium shadow-card' : 'text-foreground/80 hover:bg-card/60 hover:text-foreground',
      )}
    >
      {children}
    </button>
  )
}

/** Four networks in one mark. */
function AllNetworks() {
  return (
    <span aria-hidden className="grid size-[22px] shrink-0 grid-cols-2 place-items-center gap-px">
      {(['bch', 'ethereum', 'solana', 'base'] as const).map((id) => (
        <ChainLogo key={id} chain={id} size={10} />
      ))}
    </span>
  )
}

/** The networks on a phone: the five most used, and "More" for a grid with names. */
function NetworkRow({ chain, onChain }: { chain: ChainId | null; onChain: (chain: ChainId | null) => void }) {
  const [more, setMore] = useState(false)
  const shown = NETWORKS.slice(0, PHONE_NETWORKS)
  const hidden = chain !== null && !shown.includes(chain)
  return (
    <div className="flex flex-col">
      <div className="flex items-center justify-between gap-1.5">
        <button
          type="button"
          aria-pressed={chain === null}
          onClick={() => onChain(null)}
          className={cn(
            'h-10 rounded-full px-3.5 font-medium text-sm transition-colors',
            chain === null ? 'bg-foreground text-background' : 'bg-muted',
          )}
        >
          All
        </button>
        {shown.map((id, i) => (
          <button
            key={id}
            type="button"
            aria-label={`Only ${CHAINS[id].name}`}
            aria-pressed={chain === id}
            onClick={() => onChain(chain === id ? null : id)}
            className={cn(
              'grid size-10 place-items-center rounded-full transition-[background-color,box-shadow]',
              i === shown.length - 1 && 'max-[23rem]:hidden',
              chain === id ? 'bg-card shadow-[inset_0_0_0_2px_var(--foreground)]' : 'bg-muted',
            )}
          >
            <ChainLogo chain={id} size={22} />
          </button>
        ))}
        <button
          type="button"
          aria-expanded={more}
          onClick={() => setMore((v) => !v)}
          className={cn(
            'flex h-10 items-center gap-1 rounded-full bg-muted px-3 font-medium text-sm transition-[background-color,box-shadow]',
            hidden && 'bg-card shadow-[inset_0_0_0_2px_var(--foreground)]',
          )}
        >
          {hidden ? <ChainLogo chain={chain} size={20} /> : 'More'}
          <Icon
            icon={ArrowDown01Icon}
            size={16}
            className={cn('transition-transform duration-200', more && 'rotate-180')}
          />
        </button>
      </div>
      <Fold open={more}>
        <div className="grid grid-cols-2 gap-1.5 pt-2.5">
          {NETWORKS.slice(PHONE_NETWORKS).map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={chain === id}
              onClick={() => {
                onChain(chain === id ? null : id)
                setMore(false)
              }}
              className={cn(
                'flex min-h-11 items-center gap-2 rounded-xl bg-muted px-2.5 text-left font-medium text-sm',
                chain === id && 'bg-card shadow-[inset_0_0_0_1.5px_var(--foreground)]',
              )}
            >
              <ChainLogo chain={id} size={22} />
              {CHAINS[id].name}
            </button>
          ))}
        </div>
      </Fold>
    </div>
  )
}

function NoMatch({ query, chain, onReset }: { query: string; chain: ChainId | null; onReset: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-12 text-center text-muted-foreground text-sm">
      <p className="text-balance">
        Hashi doesn’t carry “{query.trim()}”{chain ? ` on ${CHAINS[chain].name}` : ''}.
      </p>
      <button
        type="button"
        onClick={onReset}
        className="min-h-10 rounded-full bg-muted px-4 font-medium text-foreground transition-colors hover:bg-accent"
      >
        Show every coin
      </button>
    </div>
  )
}
