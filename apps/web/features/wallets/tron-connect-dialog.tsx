'use client'

import { ArrowUpRight01Icon, Refresh01Icon } from '@hugeicons/core-free-icons'
import Image from 'next/image'
import { useEffect, useState } from 'react'
import { Icon } from '@/components/kit/icon'
import { Modal, ModalBody, ModalHeader, ModalPopup } from '@/components/kit/modal'
import { Button } from '@/components/ui/button'
import { DialogDescription } from '@/components/ui/dialog'
import {
  connectTron,
  findTronWallets,
  lastTronWallet,
  leaveTron,
  TRON_WALLETS,
  type TronProblem,
  type TronWallet,
  type TronWalletId,
} from './tron-wallet'

/** The wallet was asked and has said nothing this long: it may be behind another window, so asking again is offered. */
const QUIET_MS = 6_000

type Screen = { kind: 'list' } | { kind: 'asking' | 'missing'; wallet: TronWallet }

/** A phone's browser has no extensions: a tap opens Hashi inside the wallet app instead. Browser only. */
const onPhone = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)

/** Connect a Tron wallet: pick one, approve in it, done. Every screen has a way back. */
export function TronConnectDialog({
  open,
  onOpenChange,
  onConnected,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onConnected: (wallet: TronWallet) => void
}) {
  return (
    <Modal
      open={open}
      onOpenChange={(next) => {
        if (!next) leaveTron()
        onOpenChange(next)
      }}
    >
      <ModalPopup className="sm:max-w-[24rem] sm:rounded-[1.75rem]">
        {/* Mounted per opening, so it always starts at the list. */}
        {open ? (
          <Connect
            onConnected={(wallet) => {
              onOpenChange(false)
              onConnected(wallet)
            }}
          />
        ) : null}
      </ModalPopup>
    </Modal>
  )
}

function Connect({ onConnected }: { onConnected: (wallet: TronWallet) => void }) {
  const [screen, setScreen] = useState<Screen>({ kind: 'list' })
  const [problem, setProblem] = useState<string>()
  const [installed, setInstalled] = useState<Partial<Record<TronWalletId, boolean>>>({})
  const [phone] = useState(onPhone)
  const [last] = useState(lastTronWallet)

  useEffect(
    () =>
      findTronWallets((id, has) =>
        setInstalled((known) => (known[id] === has ? known : { ...known, [id]: has })),
      ),
    [],
  )

  const ask = async (wallet: TronWallet) => {
    setProblem(undefined)
    setScreen({ kind: 'asking', wallet })
    const failed: TronProblem | null | undefined = await connectTron(wallet)
    if (failed === null) return
    if (!failed) return onConnected(wallet)
    // On a phone the tap has just opened the wallet's app: this page only waits for the person to come back.
    if (failed.why === 'missing') return phone ? undefined : setScreen({ kind: 'missing', wallet })
    setProblem(failed.message)
    setScreen({ kind: 'list' })
  }
  const back = () => {
    leaveTron()
    setScreen({ kind: 'list' })
  }

  if (screen.kind !== 'list')
    return (
      <Asked
        key={screen.kind}
        {...screen}
        app={phone && !installed[screen.wallet.id]}
        onBack={back}
        onAgain={() => void ask(screen.wallet)}
      />
    )

  const rank = (w: TronWallet) => (w.id === last ? 0 : installed[w.id] ? 1 : 2)
  const wallets = TRON_WALLETS.filter((w) => !phone || w.app || installed[w.id]).toSorted(
    (a, b) => rank(a) - rank(b),
  )
  return (
    <>
      <ModalHeader title="Connect a Tron wallet">
        <DialogDescription className="sr-only">Pick the wallet to connect.</DialogDescription>
      </ModalHeader>
      <ModalBody className="px-4 pb-4">
        {problem ? (
          <p role="alert" className="mx-2 mb-2 text-(--warning) text-sm">
            {problem}
          </p>
        ) : null}
        <ul>
          {wallets.map((wallet) => (
            <li key={wallet.id}>
              <button
                type="button"
                onClick={() => void ask(wallet)}
                className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-2 py-2 text-left transition-colors hover:bg-muted focus-visible:bg-muted"
              >
                <WalletLogo wallet={wallet} size={38} />
                <span className="min-w-0 flex-1 truncate font-medium text-[0.9375rem]">{wallet.name}</span>
                <span className="shrink-0 text-muted-foreground text-xs">
                  {wallet.id === last ? 'Last used' : installed[wallet.id] ? 'Installed' : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </ModalBody>
    </>
  )
}

/** One wallet, alone on the screen: waiting for its answer, or how to get it. */
function Asked({
  kind,
  wallet,
  app,
  onBack,
  onAgain,
}: {
  kind: 'asking' | 'missing'
  wallet: TronWallet
  /** On a phone, with Hashi opening inside the wallet's own browser. */
  app: boolean
  onBack: () => void
  onAgain: () => void
}) {
  const asking = kind === 'asking'
  const [quiet, setQuiet] = useState(false)
  useEffect(() => {
    if (!asking) return
    const timer = setTimeout(() => setQuiet(true), app ? 1_500 : QUIET_MS)
    return () => clearTimeout(timer)
  }, [asking, app])
  const get = (primary: boolean) => (
    <Button
      variant={primary ? 'default' : 'ghost'}
      size={primary ? 'xl' : 'lg'}
      className="w-full"
      nativeButton={false}
      render={
        <a href={wallet.url} target="_blank" rel="noreferrer">
          Get {wallet.name}
        </a>
      }
    >
      Get {wallet.name}
      <Icon icon={ArrowUpRight01Icon} />
    </Button>
  )
  return (
    <>
      <ModalHeader title={wallet.name} onBack={onBack} />
      <ModalBody className="flex flex-col items-center gap-5 pt-2">
        <span className="relative grid size-24 place-items-center">
          {asking ? (
            <span className="absolute inset-0 animate-spin rounded-full border-2 border-border border-t-primary [animation-duration:1.1s] motion-reduce:animate-none" />
          ) : null}
          <WalletLogo wallet={wallet} size={52} />
        </span>
        <DialogDescription className="text-center text-base text-foreground">
          {asking
            ? app
              ? `Continue in ${wallet.name}`
              : `Approve Hashi in ${wallet.name}`
            : 'Install it, then refresh this page'}
        </DialogDescription>
        <div className="flex min-h-12 w-full flex-col gap-2">
          {asking ? (
            quiet ? (
              <>
                <Button variant="soft" size="xl" className="w-full" onClick={onAgain}>
                  <Icon icon={Refresh01Icon} />
                  Try again
                </Button>
                {app ? get(false) : null}
              </>
            ) : null
          ) : (
            <>
              {get(true)}
              <Button variant="soft" size="xl" className="w-full" onClick={() => window.location.reload()}>
                <Icon icon={Refresh01Icon} />
                Refresh
              </Button>
            </>
          )}
        </div>
      </ModalBody>
    </>
  )
}

function WalletLogo({ wallet, size }: { wallet: TronWallet; size: number }) {
  return (
    <Image
      src={wallet.icon}
      alt=""
      width={size}
      height={size}
      className="shrink-0"
      style={{ borderRadius: size * 0.28 }}
    />
  )
}
