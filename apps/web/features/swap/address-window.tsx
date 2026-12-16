'use client'

import {
  Alert02Icon,
  CheckmarkCircle02Icon,
  Delete02Icon,
  InformationCircleIcon,
  Wallet01Icon,
} from '@hugeicons/core-free-icons'
import { useQuery } from '@tanstack/react-query'
import { type ReactNode, useId, useRef, useState } from 'react'
import { Icon } from '@/components/kit/icon'
import { ChainLogo } from '@/components/kit/logos'
import { Modal, ModalBody, ModalFooter, ModalHeader, ModalPopup } from '@/components/kit/modal'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { useDebounced } from '@/features/routes/use-route-quotes'
import { forgetAddress, rememberAddress, useSavedAddresses } from '@/features/wallets/address-book'
import { CHAINS, type ChainId, type ChainKind } from '@/lib/constants/chains'
import { payoutOf } from '@/lib/constants/payouts'
import { looksLikeName, resolveName } from '@/lib/evm/ens'
import { shortAddress } from '@/lib/format'
import { checkRecipient } from '@/lib/recipient'
import { cn } from '@/lib/utils'
import type { Swap } from './use-swap'

const SHAPE: Record<ChainKind, string> = {
  bch: 'bitcoincash:q…',
  evm: '0x… or name.eth',
  solana: 'Solana address',
  tron: 'T…',
  ton: 'UQ…',
  bitcoin: 'bc1…',
}

/** Whether an exchange's deposit address is safe here, in one or two lines. */
function exchangeNote(swap: Swap, refund: boolean): { warn: boolean; text: string } {
  const { pair } = swap
  if (pair.direction !== 'out' && !refund)
    return { warn: false, text: 'Any Bitcoin Cash wallet, or your exchange’s BCH deposit address.' }
  if (pair.direction === 'local') return { warn: false, text: '' }
  const { coin } = pair
  const network = CHAINS[coin.chain].name
  switch (payoutOf(coin)) {
    case 'memo':
      return {
        warn: true,
        text: 'Use a wallet you own. Exchanges on TON need a memo, and a swap can’t carry one.',
      }
    case 'contract':
      return {
        warn: true,
        text: `Use a wallet you own. Here ${coin.symbol} is paid out by a contract, and some exchanges don’t credit that.`,
      }
    case 'plain':
      return {
        warn: false,
        text: refund
          ? `Your exchange’s ${coin.symbol} deposit address on ${network} works, or any wallet. Exchanges skip amounts under their minimum deposit.`
          : `Any wallet, or your exchange’s ${coin.symbol} deposit address on ${network}.`,
      }
  }
}

/**
 * Where money lands when it isn't a connected wallet: the receiving address, or where a refund goes. An address is
 * checked here, before it reaches the swap, and the ones used before wait below with the names people gave them.
 */
export function AddressWindow({
  swap,
  purpose,
  onClose,
}: {
  swap: Swap
  /** What is being asked; null while closed. */
  purpose: 'receive' | 'refund' | null
  onClose: () => void
}) {
  // What was asked last stays on screen while the window slides away.
  const [shown, setShown] = useState<'receive' | 'refund'>('receive')
  if (purpose && purpose !== shown) setShown(purpose)
  const input = useRef<HTMLTextAreaElement>(null)
  return (
    <Modal open={purpose !== null} onOpenChange={(open) => !open && onClose()}>
      <ModalPopup initialFocus={input} className="sm:max-w-[27rem] sm:rounded-[1.75rem]">
        <Form swap={swap} refund={shown === 'refund'} input={input} onClose={onClose} />
      </ModalPopup>
    </Modal>
  )
}

function Form({
  swap,
  refund,
  input,
  onClose,
}: {
  swap: Swap
  refund: boolean
  input: React.RefObject<HTMLTextAreaElement | null>
  onClose: () => void
}) {
  const { pair, outsideKind, outsideAddress, dispatch } = swap
  const toBch = pair.direction !== 'out' && !refund
  const kind: ChainKind = toBch ? 'bch' : outsideKind
  const chain: ChainId = toBch || pair.direction === 'local' ? 'bch' : pair.coin.chain
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const nameId = useId()
  const saved = useSavedAddresses(kind)

  const typed = text.trim()
  const settled = useDebounced(typed)
  const isName = kind === 'evm' && looksLikeName(typed)
  const lookup = useQuery({
    queryKey: ['ens', settled.toLowerCase()],
    queryFn: () => resolveName(settled),
    enabled: isName && settled === typed,
    staleTime: 60_000,
    retry: 1,
  })
  const resolving = isName && (settled !== typed || lookup.isFetching)
  const candidate = isName ? (resolving ? '' : (lookup.data ?? '')) : typed
  const check = candidate ? checkRecipient(kind, candidate) : undefined
  const problem =
    isName && !resolving && !candidate
      ? lookup.isError
        ? 'Could not look that name up. Paste the address instead.'
        : 'That name has no address.'
      : check && !check.ok
        ? check.error
        : undefined

  const use = (address: string, called?: string) => {
    rememberAddress(kind, address, called)
    dispatch(refund ? { type: 'refundTo', value: address } : { type: 'recipient', value: address })
    onClose()
  }
  const paste = async () => {
    try {
      setText((await navigator.clipboard.readText()).trim())
    } catch {
      input.current?.focus()
    }
  }
  const note = exchangeNote(swap, refund)
  // A refund can go straight back to the wallet that is already connected on that network.
  const own = refund ? outsideAddress : undefined

  return (
    <form
      className="flex min-h-0 flex-auto flex-col"
      onSubmit={(e) => {
        e.preventDefault()
        if (check?.ok) use(check.address, name || (isName ? typed : undefined))
      }}
    >
      <ModalHeader
        title={
          <span className="flex items-center gap-2.5">
            <ChainLogo chain={chain} size={26} />
            {refund ? 'Refund address' : `${CHAINS[chain].name} address`}
          </span>
        }
      >
        {refund ? (
          <p className="text-muted-foreground text-sm">
            If the swap can’t go through, your {swap.pay.symbol} comes back here.
          </p>
        ) : null}
      </ModalHeader>
      <ModalBody className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <div
            className={cn(
              'flex min-h-14 items-center gap-2 rounded-2xl bg-muted py-2 pr-2 pl-4 transition-shadow focus-within:shadow-[inset_0_0_0_1.5px_var(--ring)]',
              problem && 'shadow-[inset_0_0_0_1.5px_var(--destructive)]',
            )}
          >
            {/* It wraps, so the whole address can be read and compared on any phone. */}
            <textarea
              ref={input}
              rows={Math.max(1, Math.ceil(text.length / 26))}
              value={text}
              onChange={(e) => setText(e.target.value.replace(/\s+/g, ''))}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return
                e.preventDefault()
                e.currentTarget.form?.requestSubmit()
              }}
              placeholder={SHAPE[kind]}
              aria-label={refund ? 'Refund address' : `Address on ${CHAINS[chain].name}`}
              aria-invalid={Boolean(problem)}
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="none"
              className="field-sizing-content block w-full min-w-0 resize-none break-all bg-transparent font-mono text-sm leading-snug outline-none placeholder:text-muted-foreground pointer-coarse:text-base"
            />
            {resolving ? (
              <Spinner className="mr-2 size-4 shrink-0 text-muted-foreground" />
            ) : check?.ok ? (
              <Icon icon={CheckmarkCircle02Icon} size={20} className="mr-2 shrink-0 text-(--success)" />
            ) : typed ? null : (
              <button
                type="button"
                onClick={() => void paste()}
                className="h-10 shrink-0 rounded-xl bg-card px-3.5 font-medium text-sm shadow-card transition-colors hover:bg-background"
              >
                Paste
              </button>
            )}
          </div>
          {problem ? (
            <p role="alert" className="px-1 text-destructive text-sm">
              {problem}
            </p>
          ) : isName && check?.ok ? (
            <p className="px-1 text-muted-foreground text-sm">
              {typed} is{' '}
              <span className="font-mono text-foreground">{shortAddress(check.address, 6, 6)}</span>
            </p>
          ) : null}
        </div>

        {check?.ok && !isName && !saved.some((a) => a.address === check.address) ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={nameId} className="px-1 text-muted-foreground text-sm">
              Name it for next time (optional)
            </label>
            <input
              id={nameId}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Binance"
              maxLength={24}
              autoComplete="off"
              className="h-11 w-full rounded-xl bg-muted px-4 text-sm outline-none placeholder:text-muted-foreground focus:shadow-[inset_0_0_0_1.5px_var(--ring)] pointer-coarse:text-base"
            />
          </div>
        ) : null}

        {!typed && (own || saved.length) ? (
          <div>
            <p className="label-mono px-1 pb-1.5">Recent</p>
            <ul className="-mx-2">
              {own ? (
                <Recent
                  icon={<Icon icon={Wallet01Icon} />}
                  title="Your wallet"
                  address={own}
                  onPick={() => use(own)}
                />
              ) : null}
              {saved
                .filter((a) => a.address !== own)
                .map((a) => (
                  <Recent
                    key={a.address}
                    icon={<ChainLogo chain={chain} size={22} />}
                    title={a.name}
                    address={a.address}
                    onPick={() => use(a.address)}
                    onForget={() => forgetAddress(kind, a.address)}
                  />
                ))}
            </ul>
          </div>
        ) : null}

        {note.text ? (
          <p
            className={cn(
              'flex items-start gap-2 rounded-2xl px-3.5 py-3 text-sm leading-relaxed',
              note.warn ? 'bg-(--warning)/10' : 'bg-muted text-muted-foreground',
            )}
          >
            <Icon
              icon={note.warn ? Alert02Icon : InformationCircleIcon}
              className={cn('mt-0.5 shrink-0', note.warn && 'text-(--warning)')}
            />
            {note.text}
          </p>
        ) : null}
      </ModalBody>
      <ModalFooter>
        <Button type="submit" size="xl" className="w-full" disabled={!check?.ok}>
          Use this address
        </Button>
      </ModalFooter>
    </form>
  )
}

function Recent({
  icon,
  title,
  address,
  onPick,
  onForget,
}: {
  icon: ReactNode
  title: string | undefined
  address: string
  onPick: () => void
  onForget?: () => void
}) {
  return (
    <li className="flex items-center rounded-2xl transition-colors hover:bg-muted">
      <button
        type="button"
        onClick={onPick}
        className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-2xl px-3 text-left"
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted">{icon}</span>
        <span className="min-w-0">
          {title ? <span className="block truncate font-medium text-sm">{title}</span> : null}
          <span className={cn('block font-mono text-sm', title && 'text-muted-foreground text-xs')}>
            {shortAddress(address, 8, 6)}
          </span>
        </span>
      </button>
      {onForget ? (
        <button
          type="button"
          onClick={onForget}
          aria-label={`Forget ${title ?? shortAddress(address)}`}
          className="thumb-area mr-2 grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:text-foreground"
        >
          <Icon icon={Delete02Icon} size={16} />
        </button>
      ) : null}
    </li>
  )
}
