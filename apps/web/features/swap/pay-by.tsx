'use client'

import { PencilEdit02Icon, QrCodeIcon, Wallet01Icon } from '@hugeicons/core-free-icons'
import { Icon } from '@/components/kit/icon'
import { useSavedAddresses } from '@/features/wallets/address-book'
import { useOutsideWallets } from '@/features/wallets/outside-wallets'
import { shortAddress } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { Swap } from './use-swap'

/** Two ways, side by side, the chosen one filled in ink: nobody misses the second. */
function Switch({
  options,
  value,
  onChange,
  label,
}: {
  options: { id: string; icon: typeof Wallet01Icon; text: string }[]
  value: string
  onChange: (id: string) => void
  label: string
}) {
  return (
    <fieldset
      aria-label={label}
      className="m-0 grid min-w-0 grid-cols-2 gap-1 rounded-full border-0 bg-muted p-1"
    >
      {options.map((o) => {
        const on = o.id === value
        return (
          <button
            key={o.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(o.id)}
            className={cn(
              'flex min-h-10 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2 font-medium text-sm transition-colors',
              on
                ? 'bg-foreground text-background shadow-sm'
                : 'text-foreground/70 hover:bg-card hover:text-foreground',
            )}
          >
            <Icon icon={o.icon} size={17} className="shrink-0 max-[400px]:hidden" />
            {o.text}
          </button>
        )
      })}
    </fieldset>
  )
}

/**
 * The coin on the other network needs no wallet of its own, either way: paying in, it can come from an exchange or any
 * wallet; coming out, it can land at any address. Until a wallet is connected there, both ways stand side by side;
 * after that they live in the side's own menu (side-menu.tsx).
 */
export function PayBy({
  swap,
  onAddress,
}: {
  swap: Swap
  onAddress: (purpose: 'receive' | 'refund') => void
}) {
  const { dispatch, pair, selfSend, toAddress, refundCheck, wallet, outsideAddress, outsideKind } = swap
  const { returning } = useOutsideWallets()
  const saved = useSavedAddresses(outsideKind)
  if (pair.direction === 'local') return null
  const choosing = wallet !== undefined && !outsideAddress && !returning[wallet]

  if (pair.direction === 'out')
    return choosing ? (
      <Switch
        label={`Where the ${pair.coin.symbol} goes`}
        value={toAddress ? 'address' : 'wallet'}
        onChange={(id) => {
          dispatch({ type: 'receiveBy', value: id === 'address' ? 'address' : 'wallet' })
          // Asked for right away: the card's button may still want the paying wallet first.
          if (id === 'address') onAddress('receive')
        }}
        options={[
          { id: 'wallet', icon: Wallet01Icon, text: 'Connect wallet' },
          { id: 'address', icon: PencilEdit02Icon, text: 'Paste address' },
        ]}
      />
    ) : null

  const refund = refundCheck?.ok ? refundCheck.address : undefined
  return choosing || (selfSend && refund) ? (
    <div className="flex flex-col gap-2">
      {choosing ? (
        <Switch
          label="How you pay"
          value={selfSend ? 'send' : 'wallet'}
          onChange={(id) => dispatch({ type: 'payBy', value: id === 'send' ? 'send' : 'wallet' })}
          options={[
            { id: 'wallet', icon: Wallet01Icon, text: 'Connect wallet' },
            { id: 'send', icon: QrCodeIcon, text: 'Send it yourself' },
          ]}
        />
      ) : null}
      {selfSend && refund ? (
        <button
          type="button"
          onClick={() => onAddress('refund')}
          className="flex min-h-10 items-center justify-between gap-3 rounded-full px-3 text-sm transition-colors hover:bg-muted"
        >
          <span className="text-muted-foreground">Refunds go to</span>
          <span className="flex items-center gap-1.5 font-mono">
            {saved.find((a) => a.address === refund)?.name ?? shortAddress(refund, 6, 4)}
            <Icon icon={PencilEdit02Icon} size={14} className="text-muted-foreground" />
          </span>
        </button>
      ) : null}
    </div>
  ) : null
}
