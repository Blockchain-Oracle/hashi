'use client'

import { ArrowDown01Icon, Clock01Icon } from '@hugeicons/core-free-icons'
import { type ReactNode, type RefObject, useState } from 'react'
import { CopyButton } from '@/components/kit/copy-button'
import { Icon } from '@/components/kit/icon'
import { BrandLogo } from '@/components/kit/logos'
import { ModalBody, ModalFooter, ModalHeader } from '@/components/kit/modal'
import { Button } from '@/components/ui/button'
import { DialogDescription } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { useBchWallet } from '@/features/wallets/bch-wallet'
import type { WalletIdentity } from '@/features/wallets/identity'
import { useOutsideWallets } from '@/features/wallets/outside-wallets'
import { WalletMark } from '@/features/wallets/wallet-mark'
import { CHAINS, type ChainId, connects } from '@/lib/constants/chains'
import { depositApprovals, type FeeLineId } from '@/lib/engine/costs'
import type { SideAsset } from '@/lib/engine/pair'
import { comesBackNote } from '@/lib/engine/slippage'
import { PROVIDERS, type Route } from '@/lib/engine/types'
import {
  displayDecimals,
  formatAmount,
  formatDuration,
  formatShort,
  formatUsd,
  shortAddress,
} from '@/lib/format'
import { cn } from '@/lib/utils'
import { Fold } from './coin-rows'
import { Crossing } from './crossing'
import { RouteName } from './route-list'
import type { Swap } from './use-swap'

/** Who signs for a side, in the wallet's own name and icon. */
export interface Signer {
  name: string
  chain: ChainId
  identity: WalletIdentity | undefined
}

/** The connected wallet behind a network, named as it names itself. */
export function useSigner(): (chain: ChainId) => Signer {
  const { identity } = useOutsideWallets()
  const { wc } = useBchWallet()
  return (chain) => {
    if (chain === 'bch') {
      const name = wc.walletName ?? 'your Bitcoin Cash wallet'
      return { chain, name, identity: wc.walletIcon ? { name, icon: wc.walletIcon } : undefined }
    }
    const { kind } = CHAINS[chain]
    const own = connects(kind) ? identity[kind] : undefined
    return { chain, name: own?.name ?? `your ${CHAINS[chain].name} wallet`, identity: own }
  }
}

const TIMES = ['', 'once', 'twice', '3 times']

/** Which wallets approve, and how often: "Twice in MetaMask". With the swap contract, the trade at the end needs none. */
function approvals(route: Route, selfSend: boolean, signer: (chain: ChainId) => Signer): string {
  const { pair } = route
  const trade =
    pair.direction === 'in' && pair.bchAsset !== 'BCH' && !route.swapContract
      ? `once in ${signer('bch').name}`
      : undefined
  const paying =
    pair.direction === 'in'
      ? selfSend
        ? undefined
        : `${TIMES[route.provider === 'cauldron' ? 1 : depositApprovals(route.provider, pair.coin)]} in ${signer(pair.coin.chain).name}`
      : `${TIMES[route.signatures] ?? `${route.signatures} times`} in ${signer('bch').name}`
  const text = [paying, trade].filter(Boolean).join(', then ')
  return text ? text[0]?.toUpperCase() + text.slice(1) : 'None'
}

/** What happens if the price moves, in the words the provider's own rules support. */
function safetyNote(route: Route, slippageBps: number): string {
  if (route.provider === 'cauldron') return 'One transaction: it trades at this price or not at all.'
  if (route.pair.direction === 'out') return comesBackNote(route.provider, slippageBps)
  return route.provider === 'near'
    ? 'If the price moves too far or the deposit is late, it is refunded.'
    : 'If the price moves too far, it is refunded, minus the network fee.'
}

function rate(route: Route, pay: SideAsset, receive: SideAsset) {
  const paid = Number(route.amountIn) / 10 ** pay.decimals
  if (!paid) return ''
  const per = Number(route.amountOut) / 10 ** receive.decimals / paid
  const digits = per >= 100 ? 2 : per >= 1 ? 4 : 8
  return `1 ${pay.symbol} = ${per.toLocaleString('en-US', { maximumFractionDigits: digits })} ${receive.symbol}`
}

/**
 * The last look before any wallet is asked: the two amounts across the bridge, the least that can arrive, how long, what
 * it costs (line by line on a tap), who approves, and where the coins go. An address that was typed is shown whole, to be
 * checked. Numbers stay live while it is open.
 */
export function Review({
  swap,
  top,
  confirming,
  onCancel,
  onConfirm,
}: {
  swap: Swap
  top: RefObject<HTMLDivElement | null>
  confirming: boolean
  onCancel: () => void
  onConfirm: (options: { gasless: boolean }) => void
}) {
  const { selected: route, pay, receive, costs, depositFees, addresses, pair, selfSend } = swap
  const signer = useSigner()
  const [feesOpen, setFeesOpen] = useState(false)
  // "Pay no gas" starts off: signing a USDC authorisation to a fresh deposit address reads as a drainer to wallet
  // scanners (Blockaid in MetaMask flags it "High-risk approval"), while a plain send passes. It stays on, locked, when
  // the wallet has no ETH for the send.
  const [gaslessChoice, setGaslessChoice] = useState(false)
  if (!route || !addresses) return null

  // Gasless: sign an authorisation instead of a transfer; Hashi's relayer pays the gas (NEAR route, Base USDC).
  const gaslessOffered = swap.gaslessAvailable && route.provider === 'near' && !selfSend
  const needsGasless = swap.step.kind === 'review' && swap.step.needsGasless === true
  const gasless = gaslessOffered && (gaslessChoice || needsGasless)
  const cost = costs[route.provider]
  const chainName = pair.direction === 'local' ? 'Bitcoin Cash' : CHAINS[pair.coin.chain].name
  const fee = route.provider === 'cauldron' ? undefined : depositFees[route.provider]
  const saved = gasless ? (cost?.lines.find((l) => l.id === 'network' && !l.paidByHashi)?.usd ?? 0) : 0

  const lineLabel: Record<FeeLineId, ReactNode> = {
    bridge: (
      <span className="flex items-center gap-1.5">
        <BrandLogo brand={route.provider} size={16} /> {PROVIDERS[route.provider].name}
      </span>
    ),
    cauldron: (
      <span className="flex items-center gap-1.5">
        <BrandLogo brand="cauldron" size={16} /> Cauldron swap
      </span>
    ),
    network: pair.direction === 'in' ? `${chainName} network fee` : 'Bitcoin Cash network fee',
  }

  // Bitcoin Cash tokens live at the wallet's token-aware address; plain BCH at its plain one.
  const to = receive.coin
    ? addresses.stableSide
    : receive.symbol === 'BCH'
      ? addresses.bchPlain
      : addresses.bchToken
  const own = receive.coin ? swap.outsideAddress : undefined
  const typed = Boolean(
    to && (receive.coin ? own?.toLowerCase() !== to.toLowerCase() : swap.recipient?.ok === true),
  )
  // A bridge refunds to the paying side; a Cauldron trade either happens or leaves everything where it was.
  const refund =
    pair.direction === 'local'
      ? undefined
      : pair.direction === 'in'
        ? addresses.stableSide
        : addresses.bchPlain
  const amount = (side: SideAsset, base: bigint) =>
    formatShort(base, side.decimals, displayDecimals(side.symbol))

  return (
    <>
      <ModalHeader title="Review swap">
        <DialogDescription>
          {selfSend
            ? `Nothing moves until you send the ${pay.symbol}.`
            : 'Nothing moves until you approve in your wallet.'}
        </DialogDescription>
      </ModalHeader>

      <ModalBody className="px-0 pb-2">
        <div ref={top} tabIndex={-1} className="mx-4 rounded-[1.6rem] bg-muted px-4 pt-3 pb-4 outline-none">
          <Crossing
            state="ready"
            pay={{ symbol: pay.symbol, chain: pay.chain, amount: amount(pay, route.amountIn) }}
            receive={{
              symbol: receive.symbol,
              chain: receive.chain,
              amount: amount(receive, route.amountOut),
            }}
          >
            <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
              <Icon icon={Clock01Icon} size={14} />
              {formatDuration(route.etaSeconds)}
            </span>
          </Crossing>
        </div>

        <dl className="mx-6 mt-2 flex flex-col divide-y divide-border text-sm">
          <Row term="You get at least">
            <span className="font-mono">{amount(receive, route.minAmountOut)}</span> {receive.symbol}
          </Row>
          {cost ? (
            <div>
              <button
                type="button"
                onClick={() => setFeesOpen((v) => !v)}
                aria-expanded={feesOpen}
                className="flex min-h-11 w-full items-center justify-between gap-4 text-left"
              >
                <dt className="text-muted-foreground">Fees</dt>
                <dd className="flex items-center gap-1.5 font-mono">
                  {formatUsd(Math.max(0, cost.totalUsd - saved))}
                  <Icon
                    icon={ArrowDown01Icon}
                    className={cn(
                      'text-muted-foreground transition-transform duration-200',
                      feesOpen && 'rotate-180',
                    )}
                  />
                </dd>
              </button>
              <Fold open={feesOpen}>
                <div className="flex flex-col gap-2 pb-3 text-[0.8125rem] text-muted-foreground">
                  {cost.lines.map((line) => (
                    <p key={line.id} className="flex items-center justify-between gap-3">
                      {lineLabel[line.id]}
                      {line.paidByHashi || (line.id === 'network' && gasless) ? (
                        <span className="text-(--success)">Paid by Hashi</span>
                      ) : (
                        <span className="font-mono text-foreground">
                          {line.id === 'network' && fee && pair.direction === 'in' ? (
                            <span className="mr-2 text-muted-foreground text-xs">
                              {formatAmount(fee.native, fee.nativeDecimals, 6)} {fee.nativeSymbol}
                            </span>
                          ) : null}
                          {formatUsd(line.usd)}
                        </span>
                      )}
                    </p>
                  ))}
                  <p className="flex items-center justify-between gap-3">
                    Rate <span className="font-mono text-foreground">{rate(route, pay, receive)}</span>
                  </p>
                  <p className="flex items-center justify-between gap-3">
                    Slippage
                    <span className="font-mono text-foreground">{(swap.slippageBps / 100).toFixed(2)}%</span>
                  </p>
                </div>
              </Fold>
            </div>
          ) : null}
          <Row term="Route">
            <RouteName route={route} logos />
          </Row>
          {gaslessOffered ? (
            <div className="flex min-h-12 items-center justify-between gap-4 py-2">
              <span className="min-w-0">
                <span className="block">Pay no gas</span>
                <span className="block text-muted-foreground text-xs">
                  {needsGasless ? 'No ETH on Base: you sign, Hashi pays.' : 'You sign, Hashi pays the gas.'}
                </span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={gasless}
                aria-label="Pay no gas"
                disabled={needsGasless}
                onClick={() => setGaslessChoice((v) => !v)}
                className={cn(
                  'thumb-area relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-60',
                  gasless ? 'bg-primary' : 'bg-muted ring-1 ring-border',
                )}
              >
                <span
                  className={cn(
                    'absolute top-1 size-5 rounded-full bg-white shadow-card transition-[left]',
                    gasless ? 'left-6' : 'left-1',
                  )}
                />
              </button>
            </div>
          ) : null}
          <Row term="You approve">{approvals(route, selfSend, signer)}</Row>
          {to && typed ? (
            <div className="py-3">
              <dt className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Goes to</span>
                <span className="rounded-full bg-(--warning)/12 px-2 py-0.5 font-medium text-xs">
                  Not your wallet
                </span>
              </dt>
              <dd className="mt-1.5 flex items-center gap-1 rounded-xl bg-muted py-1.5 pr-1 pl-3 font-mono text-[0.8125rem]">
                <span className="min-w-0 flex-1 break-all">{to.replace('bitcoincash:', '')}</span>
                <CopyButton value={to} label="Copy the address it goes to" />
              </dd>
            </div>
          ) : to ? (
            <Address term="Goes to" value={to} signer={signer(receive.chain)} />
          ) : null}
          {refund ? (
            <Address
              term="Refunds go to"
              value={refund}
              signer={selfSend && refund !== swap.outsideAddress ? undefined : signer(pay.chain)}
            />
          ) : null}
        </dl>
        <p className="mx-6 mt-1 mb-3 text-muted-foreground text-xs">{safetyNote(route, swap.slippageBps)}</p>
      </ModalBody>

      <ModalFooter className="grid grid-cols-[auto_1fr] gap-2">
        <Button variant="soft" size="xl" onClick={onCancel}>
          Back
        </Button>
        <Button size="xl" onClick={() => onConfirm({ gasless })} disabled={confirming}>
          {confirming ? <Spinner className="size-4" /> : null}
          {confirming ? 'Starting…' : selfSend ? 'Show the address' : 'Swap'}
        </Button>
      </ModalFooter>
    </>
  )
}

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-4 py-2">
      <dt className="shrink-0 text-muted-foreground">{term}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  )
}

/** A wallet's address, with the wallet's own mark when it is one that is connected. */
function Address({ term, value, signer }: { term: string; value: string; signer: Signer | undefined }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-4">
      <dt className="text-muted-foreground">{term}</dt>
      <dd className="flex items-center gap-1.5 font-mono">
        {signer ? <WalletMark identity={signer.identity} chain={signer.chain} size={18} /> : null}
        <span title={value}>{shortAddress(value, 6, 4)}</span>
        <CopyButton value={value} label={`Copy: ${term.toLowerCase()}`} className="-mr-2" />
      </dd>
    </div>
  )
}
