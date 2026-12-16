'use client'

import {
  ArrowDown01Icon,
  PencilEdit02Icon,
  PlusSignIcon,
  QrCodeIcon,
  Tick02Icon,
  Wallet01Icon,
} from '@hugeicons/core-free-icons'
import { type ReactNode, useState } from 'react'
import { Icon } from '@/components/kit/icon'
import { ChainLogo } from '@/components/kit/logos'
import { Panel } from '@/components/kit/panel'
import { PopoverTrigger } from '@/components/ui/popover'
import { useSavedAddresses } from '@/features/wallets/address-book'
import { useBchWallet } from '@/features/wallets/bch-wallet'
import { NAMESPACE, useEvmWallet } from '@/features/wallets/evm-wallet'
import { WalletMark } from '@/features/wallets/wallet-mark'
import type { ChainId, WalletKind } from '@/lib/constants/chains'
import { shortAddress } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { Side } from './state'
import type { Swap } from './use-swap'

export const FAMILY: Record<WalletKind, string> = { evm: 'EVM', solana: 'Solana' }

/** How many addresses from before a menu offers; the address window has them all. */
const RECENT = 3

/**
 * The wallet line on each side of the card, and the menu behind it: only what works on that side's network. The paying
 * side picks the wallet that signs, or sending it by hand; the receiving side picks a wallet or an address. Changing
 * one side never touches the other.
 */
export function SideMenu({
  swap,
  side,
  onAddress,
}: {
  swap: Swap
  side: Side
  onAddress: (purpose: 'receive' | 'refund') => void
}) {
  const { pair, pay, receive, wallet, outsideKind, outsideAddress, recipient, selfSend, dispatch } = swap
  const [open, setOpen] = useState(false)
  const evm = useEvmWallet()
  const bch = useBchWallet()
  const asset = side === 'pay' ? pay : receive
  const onBch = !asset.coin
  const chain: ChainId = asset.chain
  const custom = side === 'receive' && recipient?.ok ? recipient.address : undefined
  const saved = useSavedAddresses(onBch ? 'bch' : outsideKind)
  const byHand = side === 'pay' && selfSend
  // Into PUSD or MUSD, and between two coins on Bitcoin Cash, it lands in the wallet that signs.
  const canPaste = side === 'receive' && swap.recipientAllowed

  const address = onBch ? (asset.symbol === 'BCH' ? bch.receive?.plain : bch.receive?.token) : outsideAddress
  const identity = onBch
    ? bch.wc.walletName
      ? { name: bch.wc.walletName, ...(bch.wc.walletIcon ? { icon: bch.wc.walletIcon } : {}) }
      : undefined
    : wallet
      ? evm.identity[wallet]
      : undefined
  const family = onBch ? 'Bitcoin Cash' : wallet ? FAMILY[wallet] : undefined

  // A wallet's own window opens next: this one leaves first, or its focus trap would hold the other.
  const leave = (next: () => void) => {
    setOpen(false)
    next()
  }
  const connect = () =>
    leave(() => {
      if (onBch) bch.openConnect()
      else if (wallet) evm.connect(NAMESPACE[wallet])
      if (side === 'pay') dispatch({ type: 'payBy', value: 'wallet' })
      else dispatch({ type: 'receiveBy', value: 'wallet' })
    })

  // Nothing connects on Tron, TON and Bitcoin: the one thing to give is an address.
  if (!family) {
    const given = side === 'pay' ? swap.refundText : custom
    const purpose = side === 'pay' ? 'refund' : 'receive'
    return (
      <button type="button" onClick={() => onAddress(purpose)} className={cn(CHIP, given && PASTED)}>
        {given
          ? `${side === 'pay' ? 'refund to' : 'to'} ${nameOf(saved, given)}`
          : side === 'pay'
            ? 'Add refund address'
            : 'Add address'}
        <Icon icon={given ? PencilEdit02Icon : PlusSignIcon} size={14} />
      </button>
    )
  }

  const waiting =
    !address &&
    (onBch
      ? bch.checking || bch.restoring || bch.paired
      : wallet !== undefined && evm.returning[wallet] === true)
  // Nothing connected on the other network: the switch above the big button asks (pay-by.tsx), so this stays quiet.
  if (!onBch && !address && !waiting && !custom && !byHand) return null
  return (
    <Panel
      title={side === 'pay' ? 'Pay from' : 'Receive to'}
      align="end"
      sideOffset={8}
      className="w-[20rem]"
      bodyClassName="px-3"
      open={open}
      onOpenChange={setOpen}
      trigger={
        <PopoverTrigger className={cn(CHIP, custom && PASTED)}>
          {custom ? (
            `to ${nameOf(saved, custom)}`
          ) : byHand ? (
            'Sent by you'
          ) : address ? (
            <>
              <WalletMark identity={identity} chain={chain} size={16} />
              {shortAddress(address)}
            </>
          ) : waiting ? (
            'Reading wallet…'
          ) : (
            <>
              <Icon icon={Wallet01Icon} size={14} />
              Connect wallet
            </>
          )}
          <Icon icon={ArrowDown01Icon} size={14} className="-mr-0.5 text-muted-foreground" />
        </PopoverTrigger>
      }
    >
      <div className="-my-2 flex flex-col max-sm:mx-1 sm:-mx-2">
        {address ? (
          <Option
            icon={<WalletMark identity={identity} chain={chain} size={34} />}
            title={identity?.name ?? `${family} wallet`}
            note={shortAddress(address, 6, 6)}
            mono
            on={!custom && !byHand}
            onClick={() =>
              leave(() =>
                dispatch(
                  side === 'pay'
                    ? { type: 'payBy', value: 'wallet' }
                    : { type: 'receiveBy', value: 'wallet' },
                ),
              )
            }
          />
        ) : null}
        {custom && !saved.some((a) => a.address === custom) ? (
          <Option
            icon={<ChainLogo chain={chain} size={34} />}
            title="Pasted address"
            note={shortAddress(custom, 6, 6)}
            mono
            on
            onClick={() => setOpen(false)}
          />
        ) : null}
        {canPaste
          ? saved
              .slice(0, RECENT)
              .map((a) => (
                <Option
                  key={a.address}
                  icon={<ChainLogo chain={chain} size={34} />}
                  title={a.name ?? 'Used before'}
                  note={shortAddress(a.address, 6, 6)}
                  mono
                  on={custom === a.address}
                  onClick={() => leave(() => dispatch({ type: 'recipient', value: a.address }))}
                />
              ))
          : null}
        <Option
          icon={<Round icon={address ? PlusSignIcon : Wallet01Icon} />}
          title={
            address ? 'Connect another wallet' : `Connect ${family === 'EVM' ? 'an' : 'a'} ${family} wallet`
          }
          onClick={connect}
        />
        {side === 'pay' && pair.direction === 'in' ? (
          <Option
            icon={<Round icon={QrCodeIcon} />}
            title="Send it yourself"
            note="From an exchange or any wallet"
            on={byHand}
            onClick={() =>
              leave(() => {
                dispatch({ type: 'payBy', value: 'send' })
                if (!swap.refundText) onAddress('refund')
              })
            }
          />
        ) : null}
        {canPaste ? (
          <Option
            icon={<Round icon={PencilEdit02Icon} />}
            title="Paste an address"
            onClick={() => leave(() => onAddress('receive'))}
          />
        ) : null}
      </div>
    </Panel>
  )
}

/** Quieter than the coin button under it: words until the pointer is on it. */
const CHIP =
  'thumb-area -mr-2 flex h-7 min-w-0 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 font-medium text-foreground/75 text-xs transition-colors hover:bg-card hover:text-foreground data-popup-open:bg-card data-popup-open:text-foreground'
/** An address someone typed is never mistaken for their own wallet. */
const PASTED = 'mr-0 bg-(--warning)/12 px-2.5 text-(--warning) hover:bg-(--warning)/20 hover:text-(--warning)'

function nameOf(saved: { address: string; name?: string }[], address: string) {
  return saved.find((a) => a.address === address)?.name ?? shortAddress(address)
}

function Round({ icon }: { icon: typeof Wallet01Icon }) {
  return (
    <span className="grid size-[34px] place-items-center rounded-full bg-muted">
      <Icon icon={icon} size={17} />
    </span>
  )
}

function Option({
  icon,
  title,
  note,
  mono = false,
  on = false,
  onClick,
}: {
  icon: ReactNode
  title: string
  note?: string
  mono?: boolean
  on?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className="flex min-h-13 w-full items-center gap-3 rounded-2xl px-2 py-2 text-left transition-colors hover:bg-muted focus-visible:bg-muted"
    >
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-sm">{title}</span>
        {note ? (
          <span className={cn('block truncate text-muted-foreground text-xs', mono && 'font-mono')}>
            {note}
          </span>
        ) : null}
      </span>
      {on ? <Icon icon={Tick02Icon} className="shrink-0 text-primary" /> : null}
    </button>
  )
}
