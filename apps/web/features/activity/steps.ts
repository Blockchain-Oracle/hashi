import type { Route } from 'next'
import { formatUnits } from 'viem'
import type { TimelineStep } from '@/components/kit/step-timeline'
import { BCH_ASSETS, type BchAssetId, OUTSIDE_COINS, type OutsideSymbol } from '@/lib/constants/assets'
import { CHAINS, type ChainId } from '@/lib/constants/chains'
import { nearIntentsUrl, thorchainUrl, txUrl } from '@/lib/constants/explorers'
import { NEAR_BCH_CONFIRMATIONS } from '@/lib/constants/limits'
import { wasCancelled } from '@/lib/engine/expiry'
import { isAsked, type SwapRecord, type SwapStatus } from '@/lib/engine/swap'
import { PROVIDERS } from '@/lib/engine/types'
import { displayDecimals, formatAmount, formatDuration } from '@/lib/format'
import type { LiveProgress } from './progress'

/**
 * How a saved swap reads on screen: its steps across both chains (the spine of its page and window), a headline, and whether
 * the tab can be closed. Derived from the record alone, so a reopened swap draws exactly as it was left.
 */

const ORDER: SwapStatus[] = ['quoted', 'deposit-sent', 'bridging', 'bch-arrived', 'swapping', 'completed']

/** The end states that stop a swap before it completes. */
const STOPPED: SwapStatus[] = ['refunded', 'failed', 'expired']

function reached(record: SwapRecord, status: SwapStatus) {
  if (STOPPED.includes(record.status)) {
    return record.events.some((e) => e.status === status)
  }
  return ORDER.indexOf(record.status) >= ORDER.indexOf(status)
}

function timeOf(record: SwapRecord, status: SwapStatus): string | undefined {
  const at = record.events.find((e) => e.status === status)?.at
  return at
    ? new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : undefined
}

export function coinOf(record: SwapRecord) {
  return OUTSIDE_COINS.find((s) => s.chain === record.stable?.chain && s.symbol === record.stable?.symbol)
}

function bchSide(id: BchAssetId) {
  return { symbol: id, decimals: BCH_ASSETS[id].decimals, chain: 'bch' as ChainId }
}

/** The coin on the other chain of a bridged record (a swap that stays on Bitcoin Cash has none). */
function stableSide(record: SwapRecord) {
  const coin = coinOf(record)
  return coin ? { symbol: coin.symbol, decimals: coin.decimals, chain: coin.chain as ChainId } : undefined
}

export function paySide(record: SwapRecord): {
  symbol: OutsideSymbol | BchAssetId
  decimals: number
  chain: ChainId
} {
  if (record.direction === 'local') return bchSide(record.bchFrom ?? 'BCH')
  if (record.direction === 'in') return stableSide(record) ?? bchSide(record.bchAsset)
  return bchSide(record.bchAsset)
}

export function receiveSide(record: SwapRecord): {
  symbol: OutsideSymbol | BchAssetId
  decimals: number
  chain: ChainId
} {
  if (record.direction === 'out') return stableSide(record) ?? bchSide(record.bchAsset)
  return bchSide(record.bchAsset)
}

/** The same swap again, its coins and its amount, as a link's query. */
export function againQuery(record: SwapRecord): string {
  const coin = record.stable ? `${record.stable.symbol}.${record.stable.chain}` : undefined
  const params = new URLSearchParams(
    record.direction === 'local' || !coin
      ? { from: record.bchFrom ?? 'BCH', to: record.bchAsset }
      : record.direction === 'in'
        ? { from: coin, to: record.bchAsset }
        : { from: record.bchAsset, to: coin },
  )
  params.set('amount', formatUnits(BigInt(record.amountIn), paySide(record).decimals))
  return params.toString()
}

export function againHref(record: SwapRecord): Route {
  return `/swap?${againQuery(record)}` as Route
}

/** Seconds left on the quoted estimate, counted from the deposit; undefined before it or once done. */
export function secondsLeft(record: SwapRecord, now: number): number | undefined {
  const sent = record.events.find((e) => e.status === 'deposit-sent')?.at
  const eta = record.quoted?.etaSeconds
  if (!sent || !eta || !['deposit-sent', 'bridging'].includes(record.status)) return undefined
  return Math.round((sent + eta * 1000 - now) / 1000)
}

/** The swap on its bridge's own explorer (NEAR Intents by deposit address, THORChain by inbound hash). */
export function bridgeExplorerUrl(record: SwapRecord): string | undefined {
  if (record.provider === 'near')
    return record.depositAddress ? nearIntentsUrl(record.depositAddress) : undefined
  if (record.provider !== 'thorchain') return undefined
  const inbound = record.direction === 'in' ? record.depositTx : record.bchTxid
  return inbound ? thorchainUrl(inbound) : undefined
}

/** `live`: what the live progress panel says right now ("block 1 of 2", "1:42 left"), for the bridge's row. */
export function trackerSteps(record: SwapRecord, now: number, live?: string): TimelineStep[] {
  const pay = paySide(record)
  const provider = PROVIDERS[record.provider].name
  const amountIn = `${formatAmount(BigInt(record.amountIn), pay.decimals, displayDecimals(pay.symbol))} ${pay.symbol}`
  // NEAR's page is there from the quote on, but until a deposit it has no transaction to show.
  const bridgeHref = reached(record, 'deposit-sent') ? bridgeExplorerUrl(record) : undefined
  const left = secondsLeft(record, now)
  const bridgeAt =
    live ?? (left === undefined ? timeOf(record, 'bridging') : left > 0 ? formatDuration(left) : 'any moment')
  const token = record.bchAsset !== 'BCH'
  const steps: TimelineStep[] = []

  const state = (done: boolean, active: boolean): TimelineStep['state'] =>
    done ? 'done' : active ? 'active' : 'pending'
  const coin = record.stable

  if (record.direction === 'local' || !coin) {
    // Staying on Bitcoin Cash: one Cauldron trade, then the asset is in the wallet.
    const receive = receiveSide(record)
    steps.push({
      id: 'swap',
      title: `Swap ${amountIn} for ${record.bchAsset} on Cauldron`,
      detail: record.cauldronTxid
        ? 'One Bitcoin Cash transaction'
        : 'One approval in your Bitcoin Cash wallet',
      chain: 'bch',
      state: state(record.status === 'completed', record.status === 'quoted'),
      ...(timeOf(record, 'completed') ? { at: timeOf(record, 'completed') as string } : {}),
      ...(record.cauldronTxid ? { href: txUrl('bch', record.cauldronTxid) } : {}),
    })
    steps.push({
      id: 'arrive',
      title: `${record.bchAsset === 'BCH' ? 'BCH' : BCH_ASSETS[record.bchAsset].name} arrives`,
      ...(record.receivedAmount
        ? {
            detail: `${formatAmount(BigInt(record.receivedAmount), receive.decimals, displayDecimals(receive.symbol))} ${receive.symbol}`,
          }
        : {}),
      chain: 'bch',
      state: state(record.status === 'completed', false),
      ...(timeOf(record, 'completed') ? { at: timeOf(record, 'completed') as string } : {}),
    })
  } else if (record.direction === 'in') {
    steps.push({
      id: 'deposit',
      title: `Deposit ${amountIn}`,
      detail:
        record.depositTx || reached(record, 'deposit-sent')
          ? `On ${CHAINS[coin.chain].name}`
          : record.selfSend
            ? `Send it from an exchange or any wallet, on ${CHAINS[coin.chain].name}`
            : `Approve in your ${CHAINS[coin.chain].name} wallet`,
      chain: coin.chain,
      state: state(Boolean(record.depositTx) || reached(record, 'deposit-sent'), record.status === 'quoted'),
      ...(timeOf(record, 'deposit-sent') ? { at: timeOf(record, 'deposit-sent') as string } : {}),
      ...(record.depositTx ? { href: txUrl(coin.chain, record.depositTx) } : {}),
    })
    steps.push({
      id: 'bridge',
      title: `${provider} turns it into BCH`,
      detail:
        record.provider === 'near'
          ? 'Solvers fill the swap; usually a few minutes'
          : 'THORChain swaps through its pools',
      chain: 'bch',
      state: state(reached(record, 'bch-arrived'), ['deposit-sent', 'bridging'].includes(record.status)),
      ...(bridgeAt ? { at: bridgeAt } : {}),
      ...(bridgeHref ? { href: bridgeHref } : {}),
    })
    steps.push({
      id: 'arrive',
      title: record.arrival
        ? record.arrival.returnTxid
          ? 'BCH back in your wallet'
          : 'BCH arrives at your swap contract'
        : 'BCH arrives',
      ...(record.bchSats ? { detail: `${formatAmount(BigInt(record.bchSats), 8, 8)} BCH` } : {}),
      chain: 'bch',
      state: state(reached(record, 'bch-arrived') || (!token && record.status === 'completed'), false),
      ...(timeOf(record, token ? 'bch-arrived' : 'completed')
        ? { at: timeOf(record, token ? 'bch-arrived' : 'completed') as string }
        : {}),
      ...(record.bchTxid ? { href: txUrl('bch', record.bchTxid) } : {}),
    })
    if (token) {
      steps.push({
        id: 'cauldron',
        title: `Swap into ${record.bchAsset} on Cauldron`,
        detail: record.cauldronTxid
          ? BCH_ASSETS[record.bchAsset].name
          : record.arrival && !record.arrival.returnTxid
            ? 'Automatic: the swap contract pays only your wallet'
            : 'One approval in your Bitcoin Cash wallet',
        chain: 'bch',
        state: state(
          record.status === 'completed',
          record.status === 'bch-arrived' || record.status === 'swapping',
        ),
        ...(timeOf(record, 'completed') ? { at: timeOf(record, 'completed') as string } : {}),
        ...(record.cauldronTxid ? { href: txUrl('bch', record.cauldronTxid) } : {}),
      })
    }
  } else {
    const coinName = `${coin.symbol} on ${CHAINS[coin.chain].name}`
    // Selling through NEAR in one approval: the sale itself pays NEAR's deposit address (a FLEX_INPUT quote).
    const saleIsDeposit =
      token &&
      record.provider === 'near' &&
      (record.bridgeQuote as { quoteRequest?: { swapType?: string } } | undefined)?.quoteRequest?.swapType ===
        'FLEX_INPUT'
    if (token && !saleIsDeposit) {
      steps.push({
        id: 'sell',
        title: `Sell ${amountIn} on Cauldron`,
        detail: 'One approval in your Bitcoin Cash wallet',
        chain: 'bch',
        state: state(
          Boolean(record.cauldronTxid) || reached(record, 'deposit-sent'),
          record.status === 'quoted' && !record.cauldronTxid,
        ),
        ...(record.cauldronTxid ? { href: txUrl('bch', record.cauldronTxid) } : {}),
      })
    }
    steps.push({
      id: 'deposit',
      title: saleIsDeposit
        ? `Sell ${amountIn} on Cauldron, paying ${provider}`
        : token
          ? `Send the BCH to ${provider}`
          : `Send ${amountIn} to ${provider}`,
      detail: record.bchTxid
        ? 'Sent on Bitcoin Cash'
        : saleIsDeposit
          ? 'One approval in your Bitcoin Cash wallet: the sale and the deposit are one transaction'
          : 'One approval in your Bitcoin Cash wallet',
      chain: 'bch',
      state: state(
        Boolean(record.bchTxid),
        record.status === 'quoted' && (!token || saleIsDeposit || Boolean(record.cauldronTxid)),
      ),
      ...(timeOf(record, 'deposit-sent') ? { at: timeOf(record, 'deposit-sent') as string } : {}),
      ...(record.bchTxid ? { href: txUrl('bch', record.bchTxid) } : {}),
    })
    // The refund time and the live wait sit in the live progress panel (live-progress.tsx), not repeated here.
    steps.push({
      id: 'bridge',
      title: `${provider} turns it into ${coin.symbol}`,
      // What it waits for before it starts; once it has started, the live panel says where it is.
      ...(record.status === 'bridging'
        ? {}
        : {
            detail:
              record.provider === 'near'
                ? `Starts after ${NEAR_BCH_CONFIRMATIONS} Bitcoin Cash blocks (about 20 minutes, sometimes more)`
                : `Starts once ${provider} counts the deposit as confirmed (one to three Bitcoin Cash blocks)`,
          }),
      state: state(record.status === 'completed', ['deposit-sent', 'bridging'].includes(record.status)),
      ...(bridgeAt ? { at: bridgeAt } : {}),
      ...(bridgeHref ? { href: bridgeHref } : {}),
    })
    steps.push({
      id: 'arrive',
      title: `${coinName} arrives`,
      chain: coin.chain,
      state: state(record.status === 'completed', false),
      ...(timeOf(record, 'completed') ? { at: timeOf(record, 'completed') as string } : {}),
      ...(record.payoutTx ? { href: txUrl(coin.chain, record.payoutTx) } : {}),
    })
  }

  if (STOPPED.includes(record.status)) {
    // The step it stopped at, then how it ended: what never happened after it is not listed.
    const stoppedAt = steps.findIndex((s) => s.state !== 'done')
    const stopped = steps[stoppedAt]
    if (stopped) {
      stopped.state = 'failed'
      delete stopped.detail
      steps.splice(stoppedAt + 1)
    }
    const note = record.events.at(-1)?.note
    const refunded = record.status === 'refunded'
    // A bridge gives back what it was paid: the coin going in, and BCH coming out (a sale's proceeds).
    const back = record.direction === 'in' ? pay : bchSide('BCH')
    const amount = record.refundedAmount
      ? `${formatAmount(BigInt(record.refundedAmount), back.decimals, displayDecimals(back.symbol))} ${back.symbol}`
      : undefined
    steps.push({
      id: 'end',
      title: refunded
        ? amount
          ? `${amount} back with you`
          : 'Back with you'
        : wasCancelled(record)
          ? 'You cancelled it'
          : record.status === 'expired'
            ? 'The quote expired'
            : 'The swap failed',
      ...(note ? { detail: wasCancelled(record) ? headline(record).close : note } : {}),
      state: refunded ? 'done' : 'failed',
      ...(timeOf(record, record.status) ? { at: timeOf(record, record.status) as string } : {}),
      ...(record.payoutTx
        ? { href: txUrl(record.direction === 'in' && coin ? coin.chain : 'bch', record.payoutTx) }
        : {}),
    })
  }
  return steps
}

export interface Headline {
  title: string
  /** Whether the tab can close, in plain words. */
  close: string
}

export function headline(record: SwapRecord, trouble?: LiveProgress['trouble']): Headline {
  const coin = record.stable
  if (trouble && (record.status === 'deposit-sent' || record.status === 'bridging')) {
    const back = record.direction === 'out' ? 'BCH' : (coin?.symbol ?? 'deposit')
    return trouble === 'returning'
      ? { title: `Your ${back} is coming back`, close: 'Safe to close this tab: it lands on its own.' }
      : {
          title: 'Waiting for the price',
          close: `Safe to close this tab: the swap finishes, or your ${back} comes back, on its own.`,
        }
  }
  const into =
    record.direction === 'in' || !coin
      ? 'into Bitcoin Cash'
      : `to ${coin.symbol} on ${CHAINS[coin.chain].name}`
  // A wallet that sends by itself (EVM, Solana, TON, Bitcoin): until its request runs out, the payment can show up at any moment.
  if (isAsked(record) && coin)
    return {
      title: `Waiting for your ${CHAINS[coin.chain].name} wallet`,
      close: 'The swap carries on by itself once the payment shows.',
    }
  // A send whose answer was lost: nobody knows yet whether it went out, so the page never says nothing was sent.
  if (record.sending)
    return {
      title: 'Checking your last approval',
      close:
        "Hashi couldn't confirm whether it went out. It is saved: check it below, and nothing new will be signed.",
    }
  switch (record.status) {
    case 'quoted':
      if (record.cauldronTxid) {
        return {
          title: `Send the BCH to ${PROVIDERS[record.provider].name}`,
          close: `Your ${record.bchAsset} was sold and the BCH is in your wallet. One more approval sends it on.`,
        }
      }
      if (record.selfSend && coin)
        return {
          title: `Send your ${coin.symbol}`,
          close: 'Nothing has been sent yet.',
        }
      return record.direction === 'local'
        ? { title: 'Approve the swap', close: 'Nothing has left your wallet yet.' }
        : { title: 'Approve the deposit', close: 'Nothing has been sent yet.' }
    case 'deposit-sent':
    case 'bridging':
      return {
        title: `Bridging ${into}`,
        close:
          record.direction === 'in' && record.bchAsset !== 'BCH'
            ? record.arrival
              ? `Safe to close: Hashi turns the BCH into ${record.bchAsset} the next time this page is open, with no approval. If not, the BCH goes back to your wallet on its own within about two hours.`
              : `Safe to close: the BCH arrives on its own. Come back for one approval that turns it into ${record.bchAsset}.`
            : 'Safe to close this tab: the bridge delivers on its own.',
      }
    case 'bch-arrived':
    case 'swapping':
      return record.arrival && !record.arrival.returnTxid
        ? {
            title: `Turning the BCH into ${record.bchAsset}`,
            close: 'No approval needed: the swap contract can only pay your wallet.',
          }
        : {
            title: `One approval left`,
            close: `The BCH is in your wallet. Approve the swap into ${record.bchAsset} whenever you are ready.`,
          }
    case 'completed':
      // Ending on Bitcoin Cash, the last transaction may still be waiting for its block: the swap's page says so below.
      return {
        title: 'Swap complete',
        close: `Your ${receiveSide(record).symbol} has arrived.`,
      }
    case 'refunded':
      return {
        title: 'Refunded',
        close:
          record.direction === 'out' && record.bchAsset !== 'BCH'
            ? `Your ${record.bchAsset} had been sold for BCH, so it came back to your wallet as BCH.`
            : 'Your deposit went back to the refund address.',
      }
    case 'failed':
      return { title: 'The swap failed', close: 'See the details below.' }
    case 'expired':
      if (wasCancelled(record))
        return {
          title: 'Swap cancelled',
          close: record.selfSend
            ? 'Nothing had arrived. If you already sent it, the swap carries on by itself.'
            : 'Nothing was sent.',
        }
      return {
        title: 'Quote expired',
        close: 'Nothing was sent: the quote ran out before your first approval. Start again for a fresh one.',
      }
  }
}
