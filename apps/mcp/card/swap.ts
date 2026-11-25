// A swap from the card: started on Hashi's server with a fresh quote held to the review (swap_start), the deposit
// sent from the person's wallet or by them, then read back until it lands. The server runs it (engine/swaps); the
// card asks the wallet and shows where it is. Every change it asks of the server carries the key from the start.

import type { Address, Hash } from 'viem'
import { GASLESS_VALIDITY_SECONDS, RESUME_DONE_MS, WATCH_MS } from './config'
import { callCard, errText, report, tell } from './host'
import {
  keyFor,
  lastSwapId,
  type PendingDeposit,
  payAttempt,
  pendingDeposit,
  rememberAttempt,
  rememberDestination,
  rememberPayout,
  rememberPending,
  rememberRefund,
  rememberSwap,
} from './memory'
import { requote } from './quotes'
import {
  type Busy,
  destinationAddress,
  direction,
  flow,
  gaslessOffered,
  payByNow,
  reviewReady,
  selectedRoute,
  session,
  stableKind,
  state,
} from './state'
import type { SwapView } from './types'
import { minutesLeft } from './ui/html'
import { tickNow } from './ui/now'
import { render } from './views'

const wallet = () => import('./wallets/evm')
/** EIP-3009 nonce: 32 random bytes (lib/engine/runner.ts relayDeposit). */
const randomNonce = () =>
  `0x${Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('')}` as Hash
/** Not worth asking a wallet to pay into a price with less time than this left. */
const DEADLINE_MARGIN_MS = 60_000
const PRICE_MOVED = /^Prices moved/

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** What Start sends: into Bitcoin Cash, the paying wallet or refund address and where it lands; out of it, where the
 * stablecoin lands and the Bitcoin Cash wallet paired here, which pays. */
function startArgs(provider: string, minOut: string) {
  const common = { from: state.from, to: state.to, amount: String(Number(state.amount)), provider, minOut }
  if (direction() === 'out')
    return { ...common, payBy: 'wallet', stableAddress: destinationAddress(), pairingId: flow.bchSession?.id }
  const payBy = payByNow()
  const pasted = flow.destMode === 'paste'
  return {
    ...common,
    payBy: gaslessOffered() && flow.gasless ? 'gasless' : payBy,
    stableAddress: payBy === 'send' ? flow.refund.trim() : (flow.evm?.address ?? ''),
    bchAddress: pasted ? flow.pasted.trim() : (flow.dest?.address ?? ''),
    ...(!pasted && flow.dest?.token ? { bchToken: flow.dest.token } : {}),
  }
}

/** Keeps what was typed for next time (in this browser): the address it landed at, the refund address. */
function rememberAddresses() {
  if (direction() === 'out') {
    if (flow.payoutMode === 'paste') rememberPayout(stableKind(), flow.payoutPasted.trim())
    return
  }
  if (flow.destMode === 'paste') rememberDestination({ address: flow.pasted.trim() })
  if (payByNow() === 'send') rememberRefund(stableKind(), flow.refund.trim())
}

/** Review swap's Start: a real quote held to the least the review showed, then the deposit or the wallet's prompt. */
export async function startSwap() {
  const route = selectedRoute()
  if (!route || !reviewReady()) return
  flow.busy = 'starting'
  flow.error = ''
  render()
  try {
    const { swap, key } = await callCard<{ swap: SwapView; key: string }>(
      'swap_start',
      startArgs(route.provider, route.atLeastBase),
    )
    session.swap = swap
    session.key = key
    session.resumable = null
    flow.busy = ''
    rememberSwap(swap.id, key)
    rememberAddresses()
    report('swap started', true, { provider: swap.provider, payBy: swap.payBy, direction: swap.direction })
    tell(
      `Hashi swap started: ${swap.pay.amount} on ${swap.pay.chainName} → ${swap.quoted?.amountOut ?? swap.receive.symbol} on ${swap.receive.chainName}. Swap id ${swap.id}. To show it again, call hashi_swap_status with this id.`,
    )
    state.view = swap.payBy === 'send' ? 'send' : 'track'
    render()
    watchSwap()
    if (swap.direction === 'out') await payFromBch()
    else if (swap.payBy !== 'send') await payFromWallet()
  } catch (e) {
    flow.busy = ''
    flow.error = messageOf(e)
    report('swap start', false, errText(e))
    render()
    // The price moved under the review: show the new one, so the person decides on what they'd really get.
    if (PRICE_MOVED.test(flow.error)) requote(0, false)
  }
}

/**
 * Out of Bitcoin Cash: Hashi's server asks the paired wallet to pay (hashi.cash's own sendDeposit), and the tracker
 * follows what the wallet is asked. `accept` is the lower floor the person accepted after prices moved.
 */
export async function payFromBch(accept?: { stage: string; floor: string }) {
  const s = session.swap
  const key = session.key
  if (!s || !key || s.direction !== 'out') return
  const pairingId = flow.bchSession?.id
  if (!pairingId) {
    flow.error = 'Connect your Bitcoin Cash wallet again to pay this swap.'
    return render()
  }
  flow.error = ''
  try {
    const { swap } = await callCard<{ swap: SwapView }>('swap_pay_bch', {
      id: s.id,
      key,
      pairingId,
      ...(accept ? { accept } : {}),
    })
    session.swap = swap
  } catch (e) {
    flow.error = messageOf(e)
  }
  render()
}

/** Prices moved before the wallet paid: the person goes on at the new, lower floor the engine offered. */
export function acceptNewPrice() {
  const ask = session.swap?.wallet
  if (ask?.state === 'moved') void payFromBch({ stage: ask.stage, floor: ask.floor })
}

function asking(busy: Busy) {
  flow.busy = busy
  if (state.view === 'track') render()
}

/** Tells the server about a deposit this card already made (a hash, or a signed gasless transfer for the relayer). */
async function reportDeposit(s: SwapView, key: string, deposit: PendingDeposit): Promise<SwapView> {
  asking('report')
  const { swap } = await callCard<{ swap: SwapView }>(
    'hash' in deposit ? 'swap_deposited' : 'swap_relay',
    'hash' in deposit ? { id: s.id, key, txHash: deposit.hash } : { id: s.id, key, ...deposit.auth },
  )
  rememberPending(s.id, undefined)
  return swap
}

/** Set before anything is awaited, so a double tap or a retry during a payment never starts a second one. */
let paying = false

const MAYBE_SENT =
  'Your wallet may have sent this already. Check its activity before paying again: a deposit that went out shows here within a few minutes.'

/**
 * Whether nothing left the paying wallet since an ask whose answer never came (true when there was none): its
 * transaction count and token balance are as they were before. Anything else, or a read that fails, means it may
 * have paid, so it is not asked again.
 */
async function nothingLeft(id: string) {
  const before = payAttempt(id)
  if (!before) return true
  try {
    const evm = await wallet()
    const now = await evm.walletSnapshot(before.chainId, before.token as Address, before.owner as Address)
    if (now.nonce > before.nonce || now.balance < BigInt(before.balance)) return false
  } catch {
    return false
  }
  rememberAttempt(id, undefined)
  return true
}

/** The person checked their wallet and nothing went out: the earlier ask is forgotten and the wallet asked again. */
export function payAgain() {
  const s = session.swap
  if (s) rememberAttempt(s.id, undefined)
  return payFromWallet()
}

/**
 * lib/engine/runner.ts, the deposit leg, run from the card with hashi.cash's own wallet actions: a NEAR Intents
 * deposit is one ERC-20 transfer; with Pay no gas it's an EIP-3009 signature that hashi.cash's relayer sends;
 * THORChain lets its router move the coins (only if it may not already), then deposits with the memo.
 *
 * A deposit the wallet made is kept before Hashi is told, so if telling fails, trying again reports that same
 * deposit and never pays twice. Before the wallet is asked, the swap is read again: still unpaid, price still good.
 */
export async function payFromWallet() {
  const s = session.swap
  const key = session.key
  const owner = flow.evm?.address
  if (paying || !s?.deposit || !s.pay.evmChainId || !owner || !key) return
  paying = true
  flow.error = ''
  flow.maybeSent = false
  let walletError = messageOf
  let refused = (_: unknown) => false
  try {
    const pending = pendingDeposit(s.id)
    if (pending) {
      session.swap = await reportDeposit(s, key, pending)
      return
    }
    // An earlier ask whose answer never came: the wallet is asked again only once it's clear nothing left it.
    if (!(await nothingLeft(s.id))) {
      flow.maybeSent = true
      flow.error = MAYBE_SENT
      return
    }
    // Asked before every wallet prompt: the swap as the server sees it now, still unpaid and its price still good.
    const notDue = async () => {
      const { swap: now } = await callCard<{ swap: SwapView }>('swap_view', { id: s.id })
      session.swap = now
      if (now.status !== 'quoted' || now.cancelled) return 'This swap no longer takes a deposit.'
      const deadline = now.deposit?.deadline
      if (deadline !== undefined && Date.now() > deadline - DEADLINE_MARGIN_MS)
        return 'This price has run out. Nothing was sent: start a new swap.'
      return ''
    }
    const stop = await notDue()
    if (stop) {
      if (session.swap?.status === 'quoted') flow.error = stop
      return
    }

    const evm = await wallet()
    walletError = evm.walletError
    refused = evm.isRefusal
    const chainId = s.pay.evmChainId
    const token = s.pay.token as Address
    const amount = BigInt(s.pay.amountBase)
    const to = s.deposit.address as Address
    if (flow.evm?.chainId !== chainId) {
      asking('switch')
      await evm.ensureChain(chainId)
      // Switching can take a while in the wallet: the price must still be good before it's asked to pay.
      const late = await notDue()
      if (late) {
        flow.error = late
        return
      }
    }

    /** Keeps the wallet's state, then asks it to send: an answer that never comes is checked against it first. */
    const send = async (ask: () => Promise<Hash>) => {
      const before = await evm.walletSnapshot(chainId, token, owner)
      rememberAttempt(s.id, {
        chainId,
        token,
        owner,
        nonce: before.nonce,
        balance: before.balance.toString(),
      })
      return ask()
    }

    let made: PendingDeposit
    if (s.payBy === 'gasless') {
      asking('sign')
      const unix = Math.floor(Date.now() / 1000)
      const validAfter = BigInt(unix - 60)
      const validBefore = BigInt(unix + GASLESS_VALIDITY_SECONDS)
      const nonce = randomNonce()
      const signed = await evm.signUsdcTransferAuthorization({
        chainId,
        usdc: token,
        from: owner,
        to,
        value: amount,
        validAfter,
        validBefore,
        nonce,
      })
      made = {
        auth: {
          from: owner,
          validAfter: validAfter.toString(),
          validBefore: validBefore.toString(),
          nonce,
          v: signed.v,
          r: signed.r,
          s: signed.s,
        },
      }
    } else if (s.provider === 'near') {
      asking('wallet')
      made = { hash: await send(() => evm.transferErc20({ chainId, token, to, amount })) }
    } else {
      const thor = s.deposit.thor
      if (!thor) throw new Error('This THORChain quote has no router. Start a new swap.')
      asking('approve')
      await evm.approveIfNeeded({ chainId, token, owner, spender: thor.router as Address, amount })
      // The allowance can take a while; the vault and its price must still be good for the deposit itself.
      const late = await notDue()
      if (late) {
        flow.error = late
        return
      }
      asking('deposit')
      made = {
        hash: await send(() =>
          evm.thorDeposit({
            chainId,
            router: thor.router as Address,
            vault: thor.vault as Address,
            token,
            amount,
            memo: thor.memo,
            expiry: BigInt(thor.expiry),
          }),
        ),
      }
    }
    rememberPending(s.id, made)
    rememberAttempt(s.id, undefined)
    session.swap = await reportDeposit(s, key, made)
    report('deposit sent from the wallet', true, { payBy: s.payBy, provider: s.provider })
  } catch (e) {
    // A "no" in the wallet sent nothing; any other end may hide a deposit that went out, so its snapshot stays.
    if (refused(e)) rememberAttempt(s.id, undefined)
    flow.error = walletError(e)
    report('deposit from the wallet', false, errText(e))
  } finally {
    paying = false
    flow.busy = ''
    render()
  }
}

/**
 * What the Now panel draws, without the times that only move its number (ticked each second): a new block, a new
 * stage or estimate redraws the panel; a fresh reading of the same wait doesn't.
 */
const progressShape = (s: SwapView) => {
  const p = s.progress
  return p
    ? [
        p.who,
        p.title,
        p.note,
        p.blocks?.have,
        p.blocks?.need,
        p.countdown?.to,
        p.countdown?.of,
        p.refundAt,
      ].join('|')
    : ''
}

let watchTimer: ReturnType<typeof setInterval> | undefined
let clockTimer: ReturnType<typeof setInterval> | undefined

/** Reads the swap back while it runs; the deposit panel's clock ticks each second without redrawing the card. */
export function watchSwap() {
  clearInterval(watchTimer)
  clearInterval(clockTimer)
  clockTimer = setInterval(() => {
    if (state.view === 'track') return tickNow()
    const deadline = session.swap?.deposit?.deadline
    const el = document.getElementById('timer')
    if (!deadline || !el || state.view !== 'send') return
    // Past the deadline the send screen is drawn once more (it says so); the clock itself keeps running for the tracker.
    if (Date.now() >= deadline) {
      if (!el.closest('.late')) render()
      return
    }
    el.textContent = minutesLeft(deadline - Date.now())
  }, 1000)
  watchTimer = setInterval(async () => {
    const s = session.swap
    if (!s || s.done || s.stopped) return clearInterval(watchTimer)
    if (document.visibilityState !== 'visible') return
    try {
      const { swap: next } = await callCard<{ swap: SwapView }>('swap_view', { id: s.id })
      if (session.swap?.id !== next.id) return
      const changed =
        next.status !== s.status ||
        next.note !== s.note ||
        JSON.stringify(next.wallet) !== JSON.stringify(s.wallet) ||
        JSON.stringify(next.steps) !== JSON.stringify(s.steps) ||
        next.links.explorer !== s.links.explorer ||
        progressShape(next) !== progressShape(s)
      session.swap = next
      // Hashi has the deposit (from this card or the bridge itself): nothing is pending any more.
      if (next.status !== 'quoted') rememberPending(next.id, undefined)
      if (state.view === 'send' && next.status !== 'quoted') state.view = 'track'
      if (changed && (state.view === 'track' || state.view === 'send')) render()
      if (next.done || next.stopped) {
        clearInterval(watchTimer)
        const outcome = next.done
          ? `done, ${next.received ?? next.quoted?.amountOut ?? next.receive.symbol} arrived on ${next.receive.chainName}`
          : `stopped (${next.status})`
        tell(`Hashi swap ${next.id}: ${outcome}.`)
      }
    } catch {}
  }, WATCH_MS)
}

/** Cancels the swap on screen, before anything is sent; the tracker then says so. */
export async function cancelCurrentSwap() {
  const s = session.swap
  if (!s || !session.key) return
  if (paying || pendingDeposit(s.id)) {
    flow.error = 'Your wallet already sent it, so the swap runs on.'
  } else {
    try {
      const { swap } = await callCard<{ swap: SwapView }>('swap_cancel', { id: s.id, key: session.key })
      session.swap = swap
      flow.error = ''
      tell(`Hashi swap ${swap.id} was cancelled before any deposit: nothing was sent.`)
    } catch (e) {
      flow.error = messageOf(e)
    }
  }
  flow.confirmCancel = false
  state.view = 'track'
  render()
}

/** Opens the card on a swap (hashi_swap_status, or the main view's row): the deposit panel if it's still due. */
export function showSwap(swap: SwapView) {
  session.swap = swap
  session.lookupId = null
  session.key = keyFor(swap.id) ?? null
  session.resumable = null
  state.view = swap.status === 'quoted' && swap.payBy === 'send' && !swap.cancelled ? 'send' : 'track'
  render()
  watchSwap()
}

/** The card was opened on a swap id but no result came: it reads the swap itself. */
export async function lookUpSwap() {
  const id = session.lookupId
  if (!id || session.swap) return
  try {
    const { swap } = await callCard<{ swap: SwapView }>('swap_view', { id })
    showSwap(swap)
  } catch {
    session.missing = true
    render()
  }
}

/** The last swap started here, if it's still running or arrived within the hour: the main view offers it. */
export async function offerLastSwap() {
  const id = lastSwapId()
  if (!id || session.swap) return
  try {
    const { swap } = await callCard<{ swap: SwapView }>('swap_view', { id })
    const arrived = swap.done && Date.now() - Date.parse(swap.steps.at(-1)?.atIso ?? '') < RESUME_DONE_MS
    if (swap.stopped || (swap.done && !arrived)) return
    session.resumable = swap
    if (state.view === 'main') render()
  } catch {}
}
