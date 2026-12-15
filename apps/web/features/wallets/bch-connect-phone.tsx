'use client'

import {
  ArrowUpRight01Icon,
  Copy01Icon,
  Link04Icon,
  QrCodeIcon,
  Refresh01Icon,
  Tick02Icon,
} from '@hugeicons/core-free-icons'
import Image from 'next/image'
import { type ReactNode, useState } from 'react'
import { Icon } from '@/components/kit/icon'
import { ModalBody, ModalHeader } from '@/components/kit/modal'
import { Button } from '@/components/ui/button'
import { DialogDescription } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { BCH_WALLETS, phoneWallets } from './bch-wallet-list'

/**
 * Connecting on a phone, one thing per screen. First the wallet on this phone: one button opens it, and someone
 * without one gets it from their own store. The code is for a wallet on another device, so it has a screen to
 * itself, where it always fits. A wallet that asks its person first takes the place of both.
 */
export function BchConnectPhone({
  uri,
  code,
  approval,
  error,
  copied,
  restarting,
  onCopy,
  onRetry,
}: {
  /** The pairing link, once there is one. */
  uri: string | null
  /** The QR code, or the spinner that stands in for it. */
  code: ReactNode
  /** Shown instead of everything else while the wallet asks its person to approve Hashi. */
  approval: ReactNode | undefined
  error: string | null
  copied: boolean
  restarting: boolean
  onCopy: () => void
  onRetry: () => void
}) {
  const [screen, setScreen] = useState<'open' | 'code'>('open')
  // The wallet app was opened from here: from then on the line under the title says what Hashi waits for.
  const [opened, setOpened] = useState(false)

  const copy = (
    <Button variant="soft" size="lg" className="px-3" disabled={!uri} onClick={onCopy}>
      <Icon icon={copied ? Tick02Icon : Copy01Icon} />
      {copied ? 'Copied' : 'Copy link'}
    </Button>
  )
  const again = (label: string, primary: boolean) => (
    <Button
      variant={primary ? 'default' : 'soft'}
      size={primary ? 'xl' : 'lg'}
      className="w-full"
      disabled={restarting}
      onClick={onRetry}
    >
      <Icon icon={Refresh01Icon} />
      {label}
    </Button>
  )

  if (approval)
    return (
      <>
        <ModalHeader title="Connect a Bitcoin Cash wallet" />
        <ModalBody className="flex flex-col gap-2">
          {approval}
          {again('Start over with a new code', false)}
        </ModalBody>
      </>
    )

  if (screen === 'code')
    return (
      <>
        <ModalHeader title="Scan with your wallet" onBack={() => setScreen('open')} />
        <ModalBody className="fade-in-0 flex animate-in flex-col items-center gap-4 duration-300">
          <p className="flex items-center gap-2 self-stretch text-muted-foreground text-sm">
            {BCH_WALLETS.map((w) => (
              <Image
                key={w.name}
                src={w.icon}
                alt={w.name}
                width={28}
                height={28}
                className="size-7 rounded-[0.6rem] bg-white"
              />
            ))}
            <span className="ml-auto">On another device</span>
          </p>
          {code}
          <div className="grid w-full">{error ? again('Try again', false) : copy}</div>
        </ModalBody>
      </>
    )

  return (
    <>
      <ModalHeader title="Connect a Bitcoin Cash wallet">
        <DialogDescription className="min-h-5">
          {error ? (
            <span className="text-destructive">{error}</span>
          ) : opened ? (
            <span className="flex items-center gap-2">
              <Spinner className="size-3.5" />
              Waiting for your wallet…
            </span>
          ) : (
            'Your keys stay in your wallet.'
          )}
        </DialogDescription>
      </ModalHeader>
      <ModalBody className="fade-in-0 flex animate-in flex-col gap-2 duration-300">
        {error ? (
          again('Try again', true)
        ) : (
          <Button
            size="xl"
            disabled={!uri}
            nativeButton={false}
            onClick={() => setOpened(true)}
            render={<a href={uri ?? undefined} />}
          >
            <Icon icon={Link04Icon} />
            Open wallet app
          </Button>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="soft" size="lg" className="px-3" disabled={!uri} onClick={() => setScreen('code')}>
            <Icon icon={QrCodeIcon} />
            QR code
          </Button>
          {copy}
        </div>

        <p className="label-mono mt-5 px-1">/ No wallet yet?</p>
        <div className="grid grid-cols-2 gap-2">
          {phoneWallets().map((w) => (
            <a
              key={w.name}
              href={w.href}
              target="_blank"
              rel="noopener noreferrer"
              className="flex min-w-0 items-center gap-2.5 rounded-2xl p-2.5 ring-1 ring-border transition-colors active:bg-muted"
            >
              <Image src={w.icon} alt="" width={36} height={36} className="rounded-[0.7rem] bg-white" />
              <span className="min-w-0">
                <span className="block truncate font-medium text-sm leading-tight">{w.name}</span>
                <span className="flex items-center gap-0.5 text-muted-foreground text-xs">
                  Get it
                  <Icon icon={ArrowUpRight01Icon} />
                </span>
              </span>
            </a>
          ))}
        </div>
      </ModalBody>
    </>
  )
}
