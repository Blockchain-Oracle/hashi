// Starting a swap from the card: a fresh quote, held to the least the review showed, then hashi.cash's own
// startSwap (the bridge's real quote and deposit address, the swap contract for PUSD or MUSD, a Cauldron sale ready
// for a swap out), checked once more against that least before anything is saved. Into Bitcoin Cash a coin
// pays; out of it, the Bitcoin Cash wallet paired on this server pays (see ./bch-wallet.ts).

import { normalizeBchAddress, toTokenAddress } from '../../../web/lib/bch/address'
import { BCH_ASSETS, type BchAssetId } from '../../../web/lib/constants/assets'
import { CHAINS } from '../../../web/lib/constants/chains'
import { routeCosts } from '../../../web/lib/engine/costs'
import { quoteRoute } from '../../../web/lib/engine/quote'
import { startSwap } from '../../../web/lib/engine/runner'
import { less, slippageFor } from '../../../web/lib/engine/slippage'
import type { SwapRecord } from '../../../web/lib/engine/swap'
import type { ProviderId } from '../../../web/lib/engine/types'
import { checkRecipient } from '../../../web/lib/recipient'
import { pairedWallet } from '../bch-pair'
import { contractsReady, usdPrices } from '../site'
import { walletSide } from './bch-wallet'
import { type CardRecord, findCoin, logFor, newCardKey, toBase } from './record'
import { saveSwap } from './store'

export type PayBy = 'wallet' | 'send' | 'gasless'

export interface StartInput {
  /** A coin on another network (SYMBOL.chain) into Bitcoin Cash, or BCH, PUSD or MUSD out of it. */
  from: string
  to: string
  amount: string
  provider: ProviderId
  payBy: PayBy
  /**
   * The least the review showed, in the received asset's base units. A fresh price under it is refused: the person
   * reviews the new one instead of paying into it.
   */
  minOut: string
  /** The other network's side: the paying wallet or a refund address (into Bitcoin Cash); where it lands (out). */
  stableAddress: string
  /** Into Bitcoin Cash: where it lands; a wallet's token-aware form may come too, and must be the same key. */
  bchAddress?: string
  bchToken?: string
  /** Out of Bitcoin Cash: the wallet paired on this server that pays (and receives any refund). */
  pairingId?: string
}

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b
/** THORChain counts every asset in 1e8 units; a coin has its own decimals. */
const fromThorUnits = (amount: bigint, decimals: number) =>
  decimals >= 8 ? amount * 10n ** BigInt(decimals - 8) : amount / 10n ** BigInt(8 - decimals)

/** Thrown when the live price is under what the person reviewed. Nothing was sent. */
export class PriceMoved extends Error {}

/** The plain and token-aware forms of one address. A token form from elsewhere must hold the same key. */
function bchAddresses(address: string, tokenForm: string | undefined) {
  const plain = normalizeBchAddress(address)
  const token = toTokenAddress(plain)
  if (tokenForm && toTokenAddress(tokenForm) !== token)
    throw new Error('The two Bitcoin Cash addresses belong to different wallets. Pair the wallet again.')
  return { bchPlain: plain, bchToken: token }
}

/**
 * The least BCH (in sats) the bridge's live quote promises: NEAR's minAmountOut, or THORChain's expected output
 * less the slippage (THORChain counts BCH in sats).
 */
function promisedSats(record: SwapRecord): bigint | undefined {
  const quote = record.bridgeQuote as
    | { quote?: { minAmountOut?: string }; expected_amount_out?: string }
    | undefined
  if (record.provider === 'near' && quote?.quote?.minAmountOut) return BigInt(quote.quote.minAmountOut)
  if (record.provider === 'thorchain' && quote?.expected_amount_out)
    return less(BigInt(quote.expected_amount_out), slippageFor('in'))
  return undefined
}

/**
 * A real quote and a saved swap, ready for the person's deposit, and the key that lets the card change it. Into
 * PUSD or MUSD always through a swap contract (one approval, and it finishes without the wallet): if hashi.cash's
 * keeper can't take one right now, the swap is refused rather than asking the wallet again later.
 */
export function startCardSwap(input: StartInput): Promise<{ record: CardRecord; key: string }> {
  return input.from in BCH_ASSETS ? startOut(input) : startIn(input)
}

/** Saves a started swap with the hash of a new card key, and returns the key (only ever sent once, to its card). */
async function keep(record: CardRecord, input: StartInput) {
  const { key, hash } = newCardKey()
  const saved: CardRecord = { ...record, cardKeyHash: hash }
  await saveSwap(saved)
  logFor(record.id)(
    'start',
    `${input.amount} ${input.from} → ${input.to} via ${input.provider}, ${input.payBy}`,
  )
  return { record: saved, key }
}

/**
 * Out of Bitcoin Cash: BCH (sent to the bridge) or PUSD and MUSD (sold on Cauldron first), paid by the wallet paired
 * on this server, whose own address receives any refund. The review's least becomes the swap's promise, which the
 * engine holds every later step to (the bridge quoted after a sale included).
 */
async function startOut(input: StartInput): Promise<{ record: CardRecord; key: string }> {
  const bchAsset = input.from as BchAssetId
  const coin = findCoin(input.to)
  const kind = CHAINS[coin.chain].kind
  if (input.payBy !== 'wallet' || !input.pairingId)
    throw new Error('A swap out of Bitcoin Cash is paid from your connected Bitcoin Cash wallet')
  const recipient = checkRecipient(kind, input.stableAddress)
  if (!recipient.ok) throw new Error(recipient.error)
  const { receive } = await walletSide(pairedWallet(input.pairingId).manager)
  const addresses = { stableSide: recipient.address, bchPlain: receive.plain, bchToken: receive.token }
  const decimals = bchAsset === 'BCH' ? 8 : BCH_ASSETS[bchAsset].decimals
  const amount = toBase(input.amount, decimals)
  const reviewed = BigInt(input.minOut)

  const pair = { direction: 'out' as const, coin, bchAsset }
  const outcome = await quoteRoute(input.provider, {
    pair,
    amount,
    slippageBps: slippageFor('out'),
    addresses,
  })
  if (!outcome.ok) throw new Error(outcome.message)
  const route = outcome.route
  if (route.minAmountOut < reviewed)
    throw new PriceMoved('Prices moved since your review. Nothing was sent: check the new price.')
  const costs = routeCosts(route, await usdPrices())
  const record: CardRecord = await startSwap(
    {
      provider: input.provider,
      pair,
      amount,
      slippageBps: slippageFor('out'),
      addresses,
      oneApproval: true,
      quoted: {
        amountOut: route.amountOut.toString(),
        // The engine checks every later quote (NEAR's one-approval deposit, the bridge after a sale) against this.
        minAmountOut: reviewed.toString(),
        etaSeconds: route.etaSeconds,
        ...(costs ? { feesUsd: costs.totalUsd } : {}),
      },
    },
    logFor('new'),
  )
  // BCH itself is quoted at once: hold that quote to the review too (a sale's bridge is quoted after it).
  const quote = record.bridgeQuote as
    | { quote?: { minAmountOut?: string }; expected_amount_out?: string }
    | undefined
  const live =
    record.provider === 'near' && quote?.quote?.minAmountOut
      ? BigInt(quote.quote.minAmountOut)
      : record.provider === 'thorchain' && quote?.expected_amount_out
        ? less(fromThorUnits(BigInt(quote.expected_amount_out), coin.decimals), slippageFor('out'))
        : undefined
  if (live !== undefined && live < reviewed)
    throw new PriceMoved('Prices moved since your review. Nothing was sent: check the new price.')
  return keep(record, input)
}

async function startIn(input: StartInput): Promise<{ record: CardRecord; key: string }> {
  const coin = findCoin(input.from)
  const bchAsset = input.to as BchAssetId
  const kind = CHAINS[coin.chain].kind
  if (!(bchAsset in BCH_ASSETS)) throw new Error('Not something Hashi delivers on Bitcoin Cash')
  if (!input.bchAddress) throw new Error('Where should it land? Give a Bitcoin Cash address')
  if (input.payBy !== 'wallet' && input.provider !== 'near')
    throw new Error('Sending it yourself and paying no gas work through NEAR Intents only')
  if (input.payBy === 'gasless' && !(coin.chain === 'base' && coin.symbol === 'USDC'))
    throw new Error('Paying no gas works for USDC on Base only')
  if (input.payBy === 'wallet' && kind !== 'evm')
    throw new Error(`Send it yourself from ${CHAINS[coin.chain].name}`)

  const refund = checkRecipient(kind, input.stableAddress)
  if (!refund.ok) throw new Error(refund.error)
  const addresses = { stableSide: refund.address, ...bchAddresses(input.bchAddress, input.bchToken) }
  const amount = toBase(input.amount, coin.decimals)
  const reviewed = BigInt(input.minOut)

  const token = bchAsset !== 'BCH'
  const contracts = token ? await contractsReady() : false
  if (token && !contracts)
    throw new Error(
      `Swaps into ${bchAsset} are paused for a moment (Hashi's swap-contract keeper is not ready). Choose BCH, or try again shortly.`,
    )
  const pair = { direction: 'in' as const, coin, bchAsset }
  const outcome = await quoteRoute(input.provider, {
    pair,
    amount,
    slippageBps: slippageFor('in'),
    addresses,
    swapContract: contracts,
  })
  if (!outcome.ok) throw new Error(outcome.message)
  const route = outcome.route
  if (route.minAmountOut < reviewed)
    throw new PriceMoved('Prices moved since your review. Nothing was sent: check the new price.')
  const arrival =
    token && route.swapContract && route.minBridgeSats
      ? { minTokens: route.minAmountOut, minBridgeSats: route.minBridgeSats }
      : undefined
  const costs = routeCosts(route, await usdPrices())

  const record: CardRecord = await startSwap(
    {
      provider: input.provider,
      pair,
      amount,
      slippageBps: slippageFor('in'),
      addresses,
      oneApproval: true,
      ...(input.payBy === 'gasless' ? { gasless: true } : {}),
      ...(input.payBy === 'send' ? { selfSend: true } : {}),
      quoted: {
        amountOut: route.amountOut.toString(),
        minAmountOut: route.minAmountOut.toString(),
        etaSeconds: route.etaSeconds,
        ...(costs ? { feesUsd: costs.totalUsd } : {}),
      },
      ...(arrival ? { arrival } : {}),
    },
    logFor('new'),
  )
  if (token && !record.arrival)
    throw new Error(
      'Hashi could not open a swap contract for this swap. Nothing was sent; try again shortly.',
    )

  // The bridge's live quote must still deliver the reviewed least. BCH itself: its minimum. PUSD or MUSD: the
  // contract pays at least sats × minTokens / minBridgeSats, so the sats it must receive for the reviewed least.
  const live = promisedSats(record)
  const needed = arrival ? ceilDiv(reviewed * arrival.minBridgeSats, arrival.minTokens) : reviewed
  if (live === undefined || live < needed)
    throw new PriceMoved('Prices moved since your review. Nothing was sent: check the new price.')

  return keep(record, input)
}
