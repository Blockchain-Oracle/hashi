// What the card may see of a swap: amounts, addresses, the deposit instructions, its steps (hashi.cash's own
// trackerSteps) and its transactions. Never the trade key, the card's key hash or the raw bridge quote.

import { bridgeExplorerUrl, trackerSteps } from '../../../web/features/activity/steps'
import { BCH_ASSETS } from '../../../web/lib/constants/assets'
import { CHAINS } from '../../../web/lib/constants/chains'
import { txUrl } from '../../../web/lib/constants/explorers'
import { quoteDeadline } from '../../../web/lib/engine/runner'
import { isTerminal } from '../../../web/lib/engine/swap'
import { displayDecimals, formatAmount, minimumToShow } from '../../../web/lib/format'
import { paymentLink } from '../../../web/lib/pay-link'
import { siteUrl } from '../site'
import { walletAsk } from './bch-wallet'
import { type CardRecord, findCoin, isReturned } from './record'
import { progressOf, waitingNote } from './worker'

const clockLabel = (at: number) =>
  new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

/** Something reached the bridge: a deposit this card saw, or the bridge moved the swap on (one sent from elsewhere). */
const PAST_DEPOSIT = ['deposit-sent', 'bridging', 'bch-arrived', 'completed', 'refunded']
const deposited = (record: CardRecord) =>
  Boolean(record.depositTx || record.bchTxid) || PAST_DEPOSIT.includes(record.status)

export function publicView(record: CardRecord) {
  const coin = record.stable ? findCoin(`${record.stable.symbol}.${record.stable.chain}`) : undefined
  const coinId = coin ? `${coin.symbol}.${coin.chain}` : ''
  const asset = record.bchAsset
  const bchDecimals = asset === 'BCH' ? 8 : BCH_ASSETS[asset].decimals
  const out = record.direction === 'out'
  // The side that is paid and the side that arrives: a coin elsewhere and a Bitcoin Cash asset, either way round.
  const bchSide = { symbol: asset, chain: 'bch', chainName: 'Bitcoin Cash', decimals: bchDecimals }
  const outside = coin
    ? {
        symbol: coin.symbol,
        chain: coin.chain,
        chainName: CHAINS[coin.chain].name,
        decimals: coin.decimals,
      }
    : undefined
  const receive = out && outside ? outside : bchSide
  const amount = (base: string | undefined, decimals: number, symbol: string) =>
    base === undefined
      ? undefined
      : `${formatAmount(BigInt(base), decimals, displayDecimals(symbol))} ${symbol}`
  const quote = record.bridgeQuote as
    | { quote?: { minAmountIn?: string }; quoteRequest?: { deadline?: string }; expiry?: number }
    | undefined
  const chain = coin ? CHAINS[coin.chain] : undefined
  // send-panel.tsx: NEAR keeps a flexible quote's address open for days, but the price was set for the hour Hashi
  // asked for, so that hour is the time to send.
  const asked = Date.parse(quote?.quoteRequest?.deadline ?? '')
  // Step times are clock labels in this server's timezone; the card gets each one's instant and shows it locally.
  const clock = new Map(record.events.map((e) => [clockLabel(e.at), new Date(e.at).toISOString()]))
  const cancelled = Boolean(record.cancelledAt) && (record.status === 'quoted' || record.status === 'expired')
  const returned = isReturned(record)
  return {
    id: record.id,
    status: record.status,
    done: record.status === 'completed',
    stopped: (isTerminal(record) && record.status !== 'completed') || cancelled || returned,
    /** Cancelled by the person before any deposit (still watched until its quote runs out). */
    cancelled,
    /** Into PUSD or MUSD: Cauldron stayed under the floor, so the swap contract sent the BCH back to the wallet. */
    returned,
    provider: record.provider,
    direction: record.direction,
    from: out ? asset : coinId,
    to: out ? coinId : asset,
    /** What arrives: its symbol, chain and decimals. */
    receive,
    payBy: record.gasless ? 'gasless' : record.selfSend ? 'send' : 'wallet',
    /** Out of Bitcoin Cash: what the paired wallet is being asked right now (sign, a refusal, prices that moved). */
    wallet: out ? (walletAsk(record.id) ?? null) : null,
    pay: out
      ? { ...bchSide, amountBase: record.amountIn, amount: amount(record.amountIn, bchDecimals, asset) }
      : coin
        ? {
            symbol: coin.symbol,
            chain: coin.chain,
            chainName: chain?.name,
            evmChainId: chain && 'evmChainId' in chain ? chain.evmChainId : undefined,
            token: coin.address,
            decimals: coin.decimals,
            amountBase: record.amountIn,
            amount: amount(record.amountIn, coin.decimals, coin.symbol),
            atLeast: quote?.quote?.minAmountIn
              ? amount(
                  // Rounded up: sending exactly what is shown is never under the bridge's own least.
                  minimumToShow(BigInt(quote.quote.minAmountIn), coin.decimals, coin.symbol).toString(),
                  coin.decimals,
                  coin.symbol,
                )
              : undefined,
          }
        : undefined,
    deposit:
      record.depositAddress && !out
        ? {
            address: record.depositAddress,
            deadline: Number.isFinite(asked) ? asked : quoteDeadline(record),
            link:
              coin && record.provider === 'near'
                ? paymentLink(coin, record.depositAddress, BigInt(record.amountIn))
                : undefined,
            thor:
              record.provider === 'thorchain' && record.router && record.memo
                ? {
                    router: record.router,
                    vault: record.depositAddress,
                    memo: record.memo,
                    expiry: String(quote?.expiry ?? ''),
                  }
                : undefined,
          }
        : undefined,
    quoted: record.quoted
      ? {
          amountOut: amount(record.quoted.amountOut, receive.decimals, receive.symbol),
          atLeast: amount(record.quoted.minAmountOut, receive.decimals, receive.symbol),
          etaSeconds: record.quoted.etaSeconds,
          feesUsd: record.quoted.feesUsd,
        }
      : undefined,
    received: amount(record.receivedAmount, receive.decimals, receive.symbol),
    addresses: record.addresses,
    contract: record.arrival
      ? { address: record.arrival.address, refundAfter: record.arrival.terms.refundAfter }
      : undefined,
    links: {
      deposit: out
        ? record.bchTxid
          ? txUrl('bch', record.bchTxid)
          : undefined
        : record.depositTx && coin
          ? txUrl(coin.chain, record.depositTx)
          : undefined,
      bridge: bridgeExplorerUrl(record),
      // Hashi's own explorer lists every swap through NEAR Intents (its search takes the deposit address); THORChain
      // swaps aren't in it, so those keep THORChain's page.
      explorer:
        record.provider === 'near' && record.depositAddress && deposited(record)
          ? siteUrl(`/explorer?q=${encodeURIComponent(record.depositAddress.replace(/^bitcoincash:/, ''))}`)
          : undefined,
      bch: record.bchTxid ? txUrl('bch', record.bchTxid) : undefined,
      trade: record.cauldronTxid ? txUrl('bch', record.cauldronTxid) : undefined,
      returned: record.arrival?.returnTxid ? txUrl('bch', record.arrival.returnTxid) : undefined,
      // With the BCH back in the wallet, the trade into the token is one approval on hashi.cash.
      site: siteUrl(
        returned
          ? `/swap?from=BCH&to=${asset}`
          : out
            ? `/swap?from=${asset}&to=${coinId}`
            : `/swap?from=${coinId}&to=${asset}`,
      ),
    },
    steps: trackerSteps(record, Date.now()).map((s) => ({
      ...s,
      detail: typeof s.detail === 'string' ? s.detail : undefined,
      ...(s.at && clock.has(s.at) ? { atIso: clock.get(s.at) } : {}),
    })),
    // Why it waits right now (prices under the floor, BCH not seen yet), or why it stopped; never a progress line.
    note:
      waitingNote(record.id) ??
      (isTerminal(record) && record.status !== 'completed' ? record.events.at(-1)?.note : undefined),
    // While a bridge carries it: who has the swap, what it waits for, and the one number that moves (the card ticks it).
    progress: progressOf(record),
    createdAt: record.createdAt,
  }
}

export type SwapView = ReturnType<typeof publicView>

/** What an agent tells a person whose swap waits for its price, or is on its way back; empty on its usual course. */
function offCourse(progress: SwapView['progress']): string {
  if (!progress?.trouble) return ''
  const refund =
    progress.refundAt === undefined
      ? ''
      : ` Until ${new Date(progress.refundAt).toISOString()}; then the deposit starts coming back.`
  return `${progress.title}. ${progress.note}${refund}`
}

/** The swap in words, for agents that read text (and for the model to talk about it). */
export function viewText(view: SwapView): string {
  const mark = { done: '✓', active: '…', failed: '✗', pending: '·' } as const
  const lines = view.steps.map((s) => `${mark[s.state]} ${s.title}${s.detail ? ` (${s.detail})` : ''}`)
  const head = view.done
    ? `Done: ${view.received ?? view.quoted?.amountOut ?? view.receive.symbol} arrived on ${view.receive.chainName}.`
    : view.cancelled
      ? 'Cancelled before any deposit: nothing was sent.'
      : view.returned
        ? `Cauldron stayed under the floor, so the BCH went back to the wallet; it can be swapped into ${view.to} on hashi.cash.`
        : view.stopped
          ? `Stopped: ${view.note ?? view.status}.`
          : `In progress (${view.status}). ${view.note ?? offCourse(view.progress)}`.trim()
  return [
    `Hashi swap ${view.id}: ${view.pay?.amount ?? ''} → ${view.receive.symbol}. ${head}`,
    ...lines,
  ].join('\n')
}
