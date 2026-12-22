'use client'

import { Wallet01Icon } from '@hugeicons/core-free-icons'
import { useState } from 'react'
import { Icon } from '@/components/kit/icon'
import { ChainLogo } from '@/components/kit/logos'
import { Panel } from '@/components/kit/panel'
import { PopoverTrigger } from '@/components/ui/popover'
import type { ChainId, WalletKind } from '@/lib/constants/chains'
import { cn } from '@/lib/utils'
import { useBchWallet } from './bch-wallet'
import { useOutsideWallets } from './outside-wallets'
import { WalletPanel } from './wallet-panel'

/** The mark that stands for each family. */
const MARKS: [WalletKind, ChainId][] = [
  ['evm', 'ethereum'],
  ['solana', 'solana'],
  ['bitcoin', 'bitcoin'],
  ['tron', 'tron'],
  ['ton', 'ton'],
]
/** Marks side by side in the button; past it, a count. */
const SHOWN = 3

/**
 * The wallet button in the nav pill, and the panel under it. Nothing behind the panel is dimmed or locked: a click
 * anywhere else, Esc or the button itself closes it, and on a phone it is a drawer to swipe away.
 */
export function WalletsMenu() {
  const [open, setOpen] = useState(false)
  const { addresses, returning } = useOutsideWallets()
  const { paired, checking, restoring } = useBchWallet()
  // A wallet still coming back after a refresh counts: it was never disconnected.
  const logos: ChainId[] = [
    ...(paired || restoring ? (['bch'] as const) : []),
    ...MARKS.flatMap(([kind, chain]) => (addresses[kind] || returning[kind] ? [chain] : [])),
  ]
  const shown = logos.length > SHOWN + 1 ? logos.slice(0, SHOWN) : logos

  return (
    <Panel
      title={logos.length ? 'Your wallets' : 'Connect a wallet'}
      align="end"
      sideOffset={14}
      className="w-[23rem] rounded-[1.75rem] before:rounded-[calc(1.75rem-1px)]"
      open={open}
      onOpenChange={setOpen}
      trigger={
        <PopoverTrigger
          className={cn(
            'thumb-area flex h-[2.125rem] shrink-0 items-center gap-2 rounded-full bg-white/10 pr-3.5 pl-2 font-medium text-[#fffaf5] text-sm transition-colors hover:bg-white/15',
            'max-sm:ml-1',
            logos.length && 'max-sm:pr-2',
          )}
          aria-label={
            logos.length
              ? `${logos.length} ${logos.length === 1 ? 'wallet' : 'wallets'} connected`
              : 'Connect wallets'
          }
        >
          {logos.length ? (
            <span className="flex -space-x-1.5">
              {shown.map((chain) => (
                <ChainLogo
                  key={chain}
                  chain={chain}
                  size={20}
                  className="ring-2 ring-[#171717] dark:ring-[#211f1e]"
                />
              ))}
              {shown.length < logos.length ? (
                <span className="z-1 grid size-5 place-items-center rounded-full bg-[#3a3634] font-mono text-[0.625rem] ring-2 ring-[#171717] dark:ring-[#211f1e]">
                  +{logos.length - shown.length}
                </span>
              ) : null}
            </span>
          ) : (
            <Icon icon={Wallet01Icon} className="ml-0.5" />
          )}
          {/* Connected, a phone shows only the wallets' marks. */}
          {/* Before the browser has looked for a stored wallet (first paint), the mark alone: never "Connect" to a returning wallet. */}
          {logos.length ? (
            <span className="hidden sm:inline">Wallets</span>
          ) : checking ? null : (
            <span>Connect</span>
          )}
        </PopoverTrigger>
      }
    >
      <WalletPanel onLeave={() => setOpen(false)} />
    </Panel>
  )
}
