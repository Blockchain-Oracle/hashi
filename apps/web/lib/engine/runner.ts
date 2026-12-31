import { binToHex, hash256, hexToBin } from '@bitauth/libauth'
import type { DappConnectionManager } from '@wizardconnect/dapp'
import { type Address, type Hash, toHex } from 'viem'
import { normalizeBchAddress } from '@/lib/bch/address'
import { WalletSignError } from '@/lib/bch/ask-wallet'
import {
  prepareBchBuy,
  prepareTokenBuy,
  prepareTokenSell,
  prepareTokenSwap,
  satsPaidTo,
} from '@/lib/bch/cauldron-trade'
import {
  BroadcastRefused,
  broadcast,
  conflictConfirmed,
  listUnspent,
  transactionHeight,
} from '@/lib/bch/electrum'
import { signRouterBuild } from '@/lib/bch/sign'
import { preparePayment, signPlanned } from '@/lib/bch/tx'
import type { WalletAddress, WalletUtxo } from '@/lib/bch/wallet'
import {
  BCH_ASSETS,
  type BchAssetId,
  NEAR_BCH_ASSET_ID,
  OUTSIDE_COINS,
  THORCHAIN_BCH_ASSET,
} from '@/lib/constants/assets'
import { CHAINS, type ChainKind } from '@/lib/constants/chains'
import { ARRIVAL_MIN_COIN_SATS, BCH_SEND_FEE_SATS } from '@/lib/constants/fees'
import {
  ASKED_LOOK_MS,
  DEFAULT_SLIPPAGE_BPS,
  FRESH_PRICE_MS,
  NEAR_BCH_DEADLINE_MS,
} from '@/lib/constants/limits'
import {
  approveIfNeeded,
  ensureChain,
  signUsdcTransferAuthorization,
  thorDeposit,
  transferCoin,
} from '@/lib/evm/actions'
import { displayDecimals, formatAmount } from '@/lib/format'
import { ProviderError } from '@/lib/http'
import { getRouter, offeredBelowFloor, routerAsset } from '@/lib/providers/cauldron'
import {
  comingBack,
  depositSeen,
  getNearQuote,
  getNearStatus,
  mayBePaid,
  type NearQuoteResponse,
  type NearStatusResponse,
  type NearSwapType,
  refundWords,
  submitNearDeposit,
  unfilled,
} from '@/lib/providers/near'
import { getThorQuote, getThorStatus, THORCHAIN_DECIMALS, type ThorQuote } from '@/lib/providers/thorchain'
import { wordsOf } from '@/lib/said-no'
import { askSolana } from '@/lib/solana/ask-wallet'
import { prepareArrival, registerArrival, tradesOnArrival } from './arrival-terms'
import { proceedsFromSell } from './cauldron-fees'
import { nearDepositMs, quoteDeadline, quoteRanOut, refundBegan, signedTooLate } from './expiry'
import {
  type AskedSide,
  type BitcoinSide,
  landedIfPaid,
  notSent,
  payFromBitcoin,
  payFromEvmOrSolana,
  payFromTon,
  payFromTron,
  RAN_OUT,
  settleOutside,
  type TronSide,
} from './outside-pay'
import { coinKey, findPayout, payoutArrived, payoutCoins, watchesPayout } from './payout'
import { waitsOnPrice } from './price-look'
import { less, momentSlippage } from './slippage'
import { advance, type PendingSend, type SwapRecord, without, withoutSending } from './swap'
import { isLocal, type Pair, PROVIDERS, type RouteVia, type SwapAddresses } from './types'

/**
 * Runs a swap one step at a time. Each step takes the saved record, does one thing (a real quote, one wallet
 * approval, one status check), and returns the next record, which the caller saves. Because every step starts
 * from the record alone, a swap interrupted at any point resumes from the same place.
 *
 *   forward:  quoted → deposit-sent → bridging → bch-arrived → completed      (BCH itself skips bch-arrived)
 *   reverse:  quoted → (sold) → deposit-sent → bridging → completed            (PUSD or MUSD: sold first, saved)
 *   local:    quoted → completed                     (one Cauldron trade on Bitcoin Cash, no bridge)
 *   any:      … → refunded | failed;  quoted → expired (the quote ran out before anything was sent)
 *
 * Every Cauldron trade is built with a floor (the Router refuses to build below it) and every bridge quote taken
 * mid-swap is checked against what the person accepted. When prices have moved past it, nothing is signed: the step
 * throws a PriceMovedError, and the person can go ahead at the new price or wait.
 */

export interface BchSide {
  manager: DappConnectionManager
  /** The wallet's coins, re-read from Electrum. */
  coins: () => Promise<WalletUtxo[]>
  receive: WalletAddress
}

/** The Solana wallet: sends a token, or SOL (`mint` null), and resolves to the signature (see reown-wallets.tsx). */
export interface SolanaSide {
  send: (transfer: { mint: string | null; to: string; amount: bigint; decimals: number }) => Promise<string>
}

/** The wallets a deposit may need: the Bitcoin Cash wallet (reverse), or the paying network's own (forward). */
export interface DepositSides {
  bch?: BchSide | undefined
  solana?: SolanaSide | undefined
  tron?: TronSide | undefined
  ton?: AskedSide | undefined
  bitcoin?: BitcoinSide | undefined
}

export type Log = (step: string, detail: string) => void

/** Which floor a price check guards: the Cauldron sale, the bridge quoted after it, or a Cauldron buy or swap. */
export type FloorStage = 'sale' | 'bridge' | 'cauldron'

/** Prices moved past what the person accepted. Nothing was signed; `floor` is the one to use if they go ahead. */
export class PriceMovedError extends Error {
  constructor(
    message: string,
    readonly stage: FloorStage,
    readonly floor: bigint,
  ) {
    super(message)
    this.name = 'PriceMovedError'
  }
}

export interface StepOptions {
  /** Saves the record between the two approvals of a sale, so a stop after the first resumes after it. */
  checkpoint?: (record: SwapRecord) => Promise<void>
  /**
   * Runs with each signed Bitcoin Cash payment just before it is broadcast, with the swap as it stands then (a
   * re-quoted bridge included), so the caller can keep both first: if the reply is lost, sending that same
   * transaction again (never a new one) settles it.
   */
  beforeBroadcast?: (stage: 'sale' | 'deposit', signedHex: string, record: SwapRecord) => Promise<void>
  /** A lower floor the person accepted after a PriceMovedError, for the stage that raised it. */
  accept?: { stage: FloorStage; floor: bigint }
  /** Whether the person closed the swap while their wallet was still asking: nothing Hashi holds signed goes out. */
  ended?: () => boolean
}

export { quoteDeadline }

/** How long to wait for a just-broadcast sale to show up before paying the bridge from it. */
const SEEN_TIMEOUT_MS = 30_000

function coinOf(record: Pick<SwapRecord, 'stable'>) {
  const coin = OUTSIDE_COINS.find(
    (s) => s.chain === record.stable?.chain && s.symbol === record.stable?.symbol,
  )
  if (!coin) throw new Error('This swap has no coin on another chain')
  return coin
}

/** The person's address on the other chain (bridged swaps only). */
function stableSideOf(record: Pick<SwapRecord, 'addresses'>): Address {
  const address = record.addresses.stableSide
  if (!address) throw new Error('This swap has no address on the other chain')
  return address as Address
}

const HEX_HASH = /^[0-9a-f]{64}$/i
const TX_HASH: Record<ChainKind, RegExp> = {
  bch: HEX_HASH,
  evm: /^0x[0-9a-f]{64}$/i,
  solana: /^[1-9A-HJ-NP-Za-km-z]{80,90}$/,
  tron: HEX_HASH,
  ton: HEX_HASH,
  bitcoin: HEX_HASH,
}

/** The refund's own transaction, only when the hash reads as one of the chain the deposit was paid on. */
function refundTxOf(record: SwapRecord, hash: string | undefined): { payoutTx?: string } {
  const kind = record.direction === 'in' && record.stable ? CHAINS[record.stable.chain].kind : 'bch'
  return hash && TX_HASH[kind].test(hash) ? { payoutTx: hash } : {}
}

function evmChainId(record: Pick<SwapRecord, 'stable'>) {
  const chain = CHAINS[coinOf(record).chain]
  if (chain.kind !== 'evm' || !('evmChainId' in chain))
    throw new Error(`${chain.name} deposits are not wired yet`)
  return chain.evmChainId
}

function toThorUnits(amount: bigint, decimals: number) {
  return decimals >= THORCHAIN_DECIMALS
    ? amount / 10n ** BigInt(decimals - THORCHAIN_DECIMALS)
    : amount * 10n ** BigInt(THORCHAIN_DECIMALS - decimals)
}

function fromThorUnits(amount: bigint, decimals: number) {
  return decimals >= THORCHAIN_DECIMALS
    ? amount * 10n ** BigInt(decimals - THORCHAIN_DECIMALS)
    : amount / 10n ** BigInt(THORCHAIN_DECIMALS - decimals)
}

const slippageOf = (record: Pick<SwapRecord, 'slippageBps'>) => record.slippageBps ?? DEFAULT_SLIPPAGE_BPS

/** `amount` less the swap's slippage. */
function lessSlippage(amount: bigint, record: Pick<SwapRecord, 'slippageBps'>) {
  return less(amount, slippageOf(record))
}

/** `amount` less what a price may move in moments (a sale about to be signed, a quote about to be taken again). */
function lessAMoment(amount: bigint, record: Pick<SwapRecord, 'slippageBps'>) {
  return less(amount, momentSlippage(slippageOf(record)))
}

function bchText(amount: bigint, asset: BchAssetId) {
  return `${formatAmount(amount, BCH_ASSETS[asset].decimals, displayDecimals(asset))} ${asset}`
}

function coinText(amount: bigint, record: Pick<SwapRecord, 'stable'>) {
  const coin = coinOf(record)
  return `${formatAmount(amount, coin.decimals, displayDecimals(coin.symbol))} ${coin.symbol}`
}

/** Builds a Cauldron trade; when the Router refuses it for falling under `min_output`, says so as a PriceMovedError. */
async function withFloor<T>(
  build: () => Promise<T>,
  moved: (offered: bigint) => PriceMovedError,
): Promise<T> {
  try {
    return await build()
  } catch (error) {
    const offered = offeredBelowFloor(error)
    if (offered !== undefined) throw moved(offered)
    throw error
  }
}

export interface StartParams {
  provider: RouteVia
  pair: Pair
  amount: bigint
  slippageBps: number
  addresses: SwapAddresses
  /** Reverse via NEAR with a token: sale and deposit as one transaction, or as two. */
  oneApproval: boolean
  /** Forward via NEAR with Base USDC: sign instead of paying gas. */
  gasless?: boolean
  /**
   * Forward via NEAR, paid by the person from an exchange or any wallet: no wallet is asked to send. The quote is
   * FLEX_INPUT (an amount a little short still swaps) and `addresses.stableSide` is the refund address they gave.
   */
  selfSend?: boolean
  /** The numbers the review showed, kept on the record for the tracker and Activity. */
  quoted?: SwapRecord['quoted']
  /**
   * Into PUSD or MUSD in one approval: the review's "at least" and the least BCH the bridge promised, which become
   * the swap contract's floor. Without it the bridge pays the wallet and the trade is a second approval.
   */
  arrival?: { minTokens: bigint; minBridgeSats: bigint }
}

/** How long a gasless authorisation stays valid (the relayer accepts up to an hour). */
const GASLESS_VALIDITY_SECONDS = 1800

/**
 * A real quote: NEAR issues a deposit address; THORChain names its vault, router and memo. Moves nothing. A swap
 * that starts with a Cauldron trade (staying on Bitcoin Cash, or selling PUSD or MUSD) needs nothing from anyone
 * yet: Cauldron prices it again when the trade is built, and a sale's bridge is quoted for what the sale produced.
 */
export async function startSwap(params: StartParams, log: Log): Promise<SwapRecord> {
  const { provider, pair, amount, slippageBps, addresses } = params
  const now = Date.now()
  const common = {
    id: crypto.randomUUID(),
    createdAt: now,
    updatedAt: now,
    provider,
    amountIn: amount.toString(),
    approvals: 0,
    ...(params.quoted ? { quoted: params.quoted } : {}),
    slippageBps,
    addresses,
    status: 'quoted' as const,
    events: [],
  }
  if (isLocal(pair)) {
    log('quote', `Cauldron: ${amount} ${pair.from} → ${pair.to}, priced again when the trade is built`)
    return advance(
      { ...common, direction: 'local', bchFrom: pair.from, bchAsset: pair.to },
      'quoted',
      'Cauldron trade ready to build',
    )
  }
  if (provider === 'cauldron') throw new Error('A bridged swap needs NEAR Intents or THORChain')
  const base: SwapRecord = {
    ...common,
    direction: pair.direction,
    stable: { chain: pair.coin.chain, symbol: pair.coin.symbol },
    bchAsset: pair.bchAsset,
    ...(params.gasless ? { gasless: true } : {}),
    ...(params.selfSend ? { selfSend: true } : {}),
  }
  const stableSide = stableSideOf(base)
  if (params.selfSend && (pair.direction !== 'in' || provider !== 'near'))
    throw new Error('Sending it yourself works into Bitcoin Cash through NEAR Intents only')

  if (pair.direction === 'out') {
    const sale = pair.bchAsset === 'BCH' ? undefined : await saleSats(pair.bchAsset, amount, log)
    // Two approvals: the bridge is quoted once the sale is done, for what it paid.
    if (sale !== undefined && !(params.oneApproval && provider === 'near')) {
      return advance(base, 'quoted', `Sale of ${pair.bchAsset} on Cauldron ready to build`, {
        bchSats: (sale - BCH_SEND_FEE_SATS).toString(),
      })
    }
    // One approval: NEAR takes a band of deposit amounts (FLEX_INPUT), and the sale pays its address directly.
    const priced =
      sale === undefined
        ? await priceBridgeOut(base, amount, log)
        : await priceBridgeOut(base, sale, log, 'FLEX_INPUT')
    const promised = params.quoted ? BigInt(params.quoted.minAmountOut) : undefined
    if (promised !== undefined && priced.minOut < promised) {
      throw new Error(
        `Prices moved: ${PROVIDERS[provider].name} would now pay at least ${coinText(priced.minOut, base)}, under the ${coinText(promised, base)} shown. Nothing was sent; review the new quote.`,
      )
    }
    return advance(base, 'quoted', `${PROVIDERS[provider].name} quote with deposit address`, priced.patch)
  }

  // Into PUSD or MUSD: the bridge pays this swap's own contract, which trades the BCH without the wallet. Its public
  // terms go to Hashi's server first; if the server cannot keep them, the bridge pays the wallet as before.
  let arrival =
    params.arrival && pair.bchAsset !== 'BCH'
      ? prepareArrival({
          bchAsset: pair.bchAsset,
          ownerAddress: addresses.bchToken,
          minTokens: params.arrival.minTokens,
          minBridgeSats: params.arrival.minBridgeSats,
          now,
        })
      : undefined
  if (arrival) {
    try {
      await registerArrival(arrival)
    } catch (error) {
      log(
        'quote',
        `swap contract not kept by the server (${error instanceof Error ? error.message : String(error)}); paying the wallet`,
      )
      arrival = undefined
    }
  }
  const bchRecipient = arrival?.address ?? addresses.bchPlain
  if (arrival)
    log(
      'quote',
      `swap contract ${arrival.address}, floor ${arrival.terms.rateNum}/${arrival.terms.rateDen} per sat`,
    )

  if (provider === 'near') {
    const response = await getNearQuote({
      dry: false,
      // Sent from an exchange, the amount can arrive a little short (its withdrawal fee): FLEX_INPUT swaps anything
      // from minAmountIn up, where EXACT_INPUT would refund it.
      swapType: params.selfSend ? 'FLEX_INPUT' : 'EXACT_INPUT',
      originAsset: pair.coin.nearAssetId,
      destinationAsset: NEAR_BCH_ASSET_ID,
      amount,
      recipient: bchRecipient,
      refundTo: stableSide,
      slippageBps,
      deadline: new Date(now + nearDepositMs(pair.coin.chain)),
    })
    const depositAddress = response.quote.depositAddress
    if (!depositAddress) throw new Error('NEAR Intents returned no deposit address')
    log(
      'quote',
      `NEAR deposit ${depositAddress}; in ${response.quote.amountIn}; out ${response.quote.amountOut} (min ${response.quote.minAmountOut}); deadline ${response.quote.deadline}`,
    )
    return advance(base, 'quoted', 'NEAR Intents quote with deposit address', {
      depositAddress,
      bridgeQuote: response,
      ...(arrival ? { arrival } : {}),
    })
  }

  const thorAsset = pair.coin.thorchainAsset
  if (!thorAsset) throw new Error('THORChain has no pool for this coin')
  const quote = await getThorQuote({
    fromAsset: thorAsset,
    toAsset: THORCHAIN_BCH_ASSET,
    amount: toThorUnits(amount, pair.coin.decimals),
    destination: bchRecipient,
    // From an EVM chain the refund address fits the memo, so a refund goes where the review says.
    refundAddress: stableSide,
    toleranceBps: slippageBps,
  })
  if (!quote.inbound_address || !quote.memo) throw new Error('THORChain returned no vault or memo')
  log(
    'quote',
    `THORChain vault ${quote.inbound_address}; memo ${quote.memo}; expected ${quote.expected_amount_out}`,
  )
  return advance(base, 'quoted', 'THORChain quote', {
    depositAddress: quote.inbound_address,
    memo: quote.memo,
    ...(quote.router ? { router: quote.router } : {}),
    bridgeQuote: quote,
    ...(arrival ? { arrival } : {}),
  })
}

/** What Cauldron pays for a whole PUSD or MUSD sale right now, after its fees, in sats. */
async function saleSats(asset: 'PUSD' | 'MUSD', amount: bigint, log: Log): Promise<bigint> {
  const sale = await getRouter().quote({ sell: routerAsset(asset), buy: 'bch', amount, side: 'sell' })
  const net = proceedsFromSell(BigInt(sale.output_amount ?? '0'), sale.pools)
  log('cauldron', `sale ≈ ${sale.output_amount} sats over ${sale.pools} pools; ${net} sats after its fees`)
  return net
}

/** NEAR's quote for `sats` of BCH going out: a price alone (`dry`), or one with a deposit address. */
function nearOut(
  record: SwapRecord,
  sats: bigint,
  { dry, swapType, signal }: { dry: boolean; swapType: NearSwapType; signal?: AbortSignal },
) {
  return getNearQuote(
    {
      dry,
      swapType,
      originAsset: NEAR_BCH_ASSET_ID,
      destinationAsset: coinOf(record).nearAssetId,
      amount: sats,
      recipient: stableSideOf(record),
      refundTo: record.addresses.bchPlain,
      slippageBps: slippageOf(record),
      deadline: new Date(Date.now() + NEAR_BCH_DEADLINE_MS),
    },
    signal,
  )
}

/**
 * THORChain's quote for `sats` of BCH going out. No refund address: it does not fit a Bitcoin Cash memo, so THORChain
 * refunds to the deposit's first input, which sendToBridge makes the person's own receive address.
 */
function thorOut(record: SwapRecord, sats: bigint, signal?: AbortSignal) {
  const toAsset = coinOf(record).thorchainAsset
  if (!toAsset) throw new Error('THORChain has no pool for this coin')
  return getThorQuote(
    {
      fromAsset: THORCHAIN_BCH_ASSET,
      toAsset,
      amount: sats,
      destination: stableSideOf(record),
      toleranceBps: slippageOf(record),
    },
    signal,
  )
}

/**
 * A bridge quote for sending `sats` of BCH out to the other chain: NEAR's deposit address, or THORChain's vault and
 * memo. `out` is what it expects to pay and `minOut` the least, in the receiving coin's base units.
 */
async function priceBridgeOut(
  record: SwapRecord,
  sats: bigint,
  log: Log,
  swapType: NearSwapType = 'EXACT_INPUT',
) {
  const coin = coinOf(record)
  const bridgeQuotedAt = Date.now()
  if (record.provider === 'near') {
    const response = await nearOut(record, sats, { dry: false, swapType })
    const raw = response.quote.depositAddress
    if (!raw) throw new Error('NEAR Intents returned no deposit address')
    const depositAddress = normalizeBchAddress(raw)
    log(
      'quote',
      `NEAR deposit ${depositAddress}; in ${response.quote.amountIn} (from ${response.quote.minAmountIn}); out ${response.quote.amountOut} (min ${response.quote.minAmountOut}); deadline ${response.quote.deadline}`,
    )
    return {
      out: BigInt(response.quote.amountOut),
      minOut: BigInt(response.quote.minAmountOut),
      patch: { depositAddress, bridgeQuote: response, bridgeQuotedAt, bchSats: response.quote.amountIn },
    }
  }
  const quote = await thorOut(record, sats)
  if (!quote.inbound_address || !quote.memo) throw new Error('THORChain returned no vault or memo')
  const minimum = quote.recommended_min_amount_in ? BigInt(quote.recommended_min_amount_in) : 0n
  if (sats < minimum) throw new Error(`THORChain needs at least ${bchText(minimum, 'BCH')} for this route`)
  log(
    'quote',
    `THORChain vault ${quote.inbound_address}; memo ${quote.memo}; expected ${quote.expected_amount_out}`,
  )
  const out = fromThorUnits(BigInt(quote.expected_amount_out), coin.decimals)
  return {
    out,
    minOut: lessSlippage(out, record),
    patch: {
      depositAddress: normalizeBchAddress(quote.inbound_address),
      memo: quote.memo,
      ...(quote.router ? { router: quote.router } : {}),
      bridgeQuote: quote,
      bridgeQuotedAt,
      bchSats: sats.toString(),
    },
  }
}

const quoteAge = (record: SwapRecord) => Date.now() - (record.bridgeQuotedAt ?? record.createdAt)

/**
 * A cash-out whose bridge price is no longer fresh: the wallet may be asked minutes after the review, and a payment sent
 * at an old price can wait at the bridge until its refund. A new price the person just accepted is always taken anew.
 */
function needsNewPrice(record: SwapRecord, options: StepOptions): boolean {
  return options.accept?.stage === 'bridge' || quoteAge(record) >= FRESH_PRICE_MS
}

/**
 * The swap with the bridge's price now, held to what the person accepted; `kept` says where their money is if it no
 * longer does. NEAR gives a new deposit address with it. The old one was never paid: Hashi alone sends a Bitcoin Cash
 * payment, and one whose answer was lost is settled before this. Saved before the wallet is asked.
 */
async function atPriceNow(
  record: SwapRecord,
  sats: bigint,
  kept: string,
  log: Log,
  options: StepOptions,
  swapType?: NearSwapType,
): Promise<SwapRecord> {
  const priced = await priceBridgeOut(record, sats, log, swapType)
  const { quoted } = record
  const promised = quoted ? BigInt(quoted.minAmountOut) : undefined
  const floor = options.accept?.stage === 'bridge' ? options.accept.floor : promised
  if (floor !== undefined && priced.minOut < floor) {
    const next = lessAMoment(priced.minOut, record)
    throw new PriceMovedError(
      `Prices moved: ${PROVIDERS[record.provider].name} would now pay about ${coinText(priced.out, record)}, and at least ${coinText(next, record)}, under the ${coinText(floor, record)} you accepted. ${kept}`,
      'bridge',
      next,
    )
  }
  // The least the person has agreed to, not this quote's own: the next one may be a little lower again.
  const least = promised !== undefined && floor !== undefined && floor < promised ? floor : promised
  const next: SwapRecord = {
    ...record,
    ...priced.patch,
    updatedAt: Date.now(),
    ...(quoted && least !== undefined
      ? { quoted: { ...quoted, amountOut: priced.out.toString(), minAmountOut: least.toString() } }
      : {}),
  }
  await options.checkpoint?.(next)
  return next
}

/** How long the last look at a price may take before the payment goes out without it. */
const LAST_LOOK_MS = 8_000

/**
 * What the bridge would pay for `sats` right now, with no quote taken: zero when it answers that it can't take them
 * (halted, nobody to fill it), undefined when it cannot be read.
 */
async function bridgePays(record: SwapRecord, sats: bigint, log: Log): Promise<bigint | undefined> {
  const signal = AbortSignal.timeout(LAST_LOOK_MS)
  try {
    if (record.provider === 'near') {
      const { quote } = await nearOut(record, sats, { dry: true, swapType: 'EXACT_INPUT', signal })
      return BigInt(quote.amountOut)
    }
    const quote = await thorOut(record, sats, signal)
    return fromThorUnits(BigInt(quote.expected_amount_out), coinOf(record).decimals)
  } catch (error) {
    log('price', `not read again: ${wordsOf(error)}`)
    return refusesTrade(error) ? 0n : undefined
  }
}

/** A bridge's own "no" to a trade, not a limit on asking, a timeout or a fault on its side. */
function refusesTrade(error: unknown): boolean {
  const status = error instanceof ProviderError ? error.status : undefined
  return status !== undefined && status >= 400 && status < 500 && ![401, 403, 408, 429].includes(status)
}

/** What the swap's own quote expects the bridge to pay, and the least it may. */
function quotedOut(record: SwapRecord): { out: bigint; minOut: bigint } {
  if (record.provider === 'near') {
    const { quote } = record.bridgeQuote as NearQuoteResponse
    return { out: BigInt(quote.amountOut), minOut: BigInt(quote.minAmountOut) }
  }
  const { expected_amount_out } = record.bridgeQuote as ThorQuote
  const out = fromThorUnits(BigInt(expected_amount_out), coinOf(record).decimals)
  return { out, minOut: lessSlippage(out, record) }
}

/**
 * The bridge's price now, when it has fallen too far for a signed payment of `sats` to go out; undefined when it may. A
 * wallet can sit on its request (15 minutes, on 2026-12-31, while BCH fell: the swap could no longer be filled when it
 * reached NEAR, and waited hours for its refund). So one signed late goes out only while at least half the room between
 * the expected price and the least one is still there. A price that cannot be read never holds one back.
 */
async function pricedOut(record: SwapRecord, sats: bigint, log: Log): Promise<bigint | undefined> {
  if (quoteAge(record) < FRESH_PRICE_MS) return undefined
  const { out, minOut } = quotedOut(record)
  const now = await bridgePays(record, sats, log)
  if (now === undefined) return undefined
  log('price', `${now} now, ${out} quoted, ${minOut} least`)
  return (now - minOut) * 2n >= out - minOut ? undefined : now
}

/** Before a payment the wallet has just signed goes to a bridge: in time, and at a price that still leaves room. */
async function stillWorthSending(record: SwapRecord, sats: bigint, kept: string, log: Log): Promise<void> {
  stillOpen(record)
  const now = await pricedOut(record, sats, log)
  if (now === undefined) return
  const bridge = PROVIDERS[record.provider].name
  if (now === 0n) throw new Error(`${bridge} can't take this swap right now. ${kept} Try again in a while.`)
  const floor = lessAMoment(lessSlippage(now, record), record)
  throw new PriceMovedError(
    `Prices moved while your wallet was open: ${bridge} would now pay about ${coinText(now, record)}, and at least ${coinText(floor, record)}, not the ${coinText(quotedOut(record).out, record)} you were asked at. ${kept}`,
    'bridge',
    floor,
  )
}

/** Whether a signed payment to the bridge whose answer was lost may be sent again: the same rules as the first time. */
export async function mayResend(record: SwapRecord, log: Log): Promise<boolean> {
  if (signedTooLate(record)) return false
  return !record.bchSats || (await pricedOut(record, BigInt(record.bchSats), log)) === undefined
}

const NOTHING_SENT = 'Nothing was sent.'

/**
 * A swap still waiting for its first approval when its quote runs out ends as expired: nothing was sent. NEAR is
 * asked first, in case a deposit went out but the tab closed before it was saved.
 */
export async function expireIfStale(
  record: SwapRecord,
  now: number,
  log: Log,
  deadline = quoteDeadline(record),
): Promise<SwapRecord> {
  // A send whose answer was lost may have gone out: it is settled (found, proven dead, or still open), never expired
  // as "nothing was sent", and the swap keeps its "Check your last approval".
  if (record.sending) return record
  if (deadline === undefined || now < deadline) return record
  if (record.provider === 'near' && record.depositAddress) {
    const status = await getNearStatus(record.depositAddress)
    if (mayBePaid(status)) {
      log('bridge', `NEAR ${status.statusText} after the deadline: a deposit was made`)
      return advance(record, 'deposit-sent', 'NEAR Intents found a deposit')
    }
  }
  log('expired', `the quote ran out at ${new Date(deadline).toISOString()}`)
  return advance(record, 'expired', 'The quote ran out before anything was sent')
}

/**
 * The wallet can take minutes to sign. A signed payment to a bridge goes out only while its quote is still good;
 * past it, nothing is broadcast and the person starts a new swap (a late deposit would come back as a refund).
 */
function stillOpen(record: SwapRecord) {
  if (!signedTooLate(record)) return
  // Out of Bitcoin Cash the next approval takes a new price by itself.
  throw new Error(record.direction === 'out' && !quoteRanOut(record) ? SIGNED_LATE : RAN_OUT)
}

const SIGNED_LATE =
  'That approval took too long, so its price is too old to send. Nothing was sent: approve again at the price now.'

/**
 * Asks NEAR about a swap's own deposit address: the same record while it still waits for a deposit, or the swap on its
 * way once one is there, whoever sent it. A swap someone cancels, or cancelled, carries on from here.
 */
export async function followDeposit(record: SwapRecord, log: Log): Promise<SwapRecord> {
  if (record.provider !== 'near' || !record.depositAddress) return record
  // Asked of a wallet that sends by itself: its own network shows the payment before NEAR does. When that network cannot
  // be read, NEAR's word is enough here: a swap closed on it stays watched, and nothing new is asked.
  const paid = await landedIfPaid(record, log).catch(() => undefined)
  if (paid) return paid
  const status = await getNearStatus(record.depositAddress)
  if (!mayBePaid(status)) return record
  // A swap already ended comes back only for a deposit NEAR can show, never for a word about an address that closed unpaid.
  if (record.status === 'expired' && !depositSeen(status)) return record
  const tx = status.swapDetails.originChainTxHashes[0]?.hash
  log('bridge', `NEAR saw the deposit${tx ? ` ${tx}` : ''}: ${status.statusText}`)
  return advance(record, 'deposit-sent', 'NEAR Intents received your deposit', tx ? { depositTx: tx } : {})
}

/** The person's deposit: one or two wallet approvals, depending on the route (the trade itself, on Bitcoin Cash). */
export async function sendDeposit(
  record: SwapRecord,
  sides: DepositSides,
  log: Log,
  options: StepOptions = {},
): Promise<SwapRecord> {
  // The person pays a send-it-yourself swap from outside Hashi: a wallet here is never asked to send it too.
  if (record.selfSend) throw new Error('You send this one yourself, from an exchange or any wallet')
  // A send whose answer was lost comes first: found on the network or sent again as it is, never signed anew.
  if (record.sending) {
    record = await settlePending(record, options, log)
    if (record.status !== 'quoted') return record
  }
  // Never pay into a quote that has run out: a NEAR address past its deadline, or a rotated THORChain vault.
  const deadline = quoteDeadline(record)
  if (deadline !== undefined && Date.now() >= deadline) return expireIfStale(record, Date.now(), log)

  const { bch } = sides
  if (record.direction === 'local') {
    if (!bch) throw new Error('Connect a Bitcoin Cash wallet first')
    return tradeOnCauldron(record, bch, log, options)
  }
  const amount = BigInt(record.amountIn)

  if (record.direction === 'in') {
    const depositAddress = record.depositAddress
    if (!depositAddress) throw new Error('No deposit address on this swap')
    const coin = coinOf(record)
    const { kind } = CHAINS[coin.chain]
    // Not a swap just started, and not known to have been asked: a wallet may still have paid it (an answer lost before
    // Hashi kept that a wallet was asked). NEAR is read first.
    if (
      (kind === 'evm' || kind === 'solana') &&
      record.askedAt === undefined &&
      Date.now() - record.createdAt > ASKED_LOOK_MS
    ) {
      const paid = await followDeposit(record, log)
      if (paid !== record) return paid
    }
    if (kind === 'tron') return payFromTron(record, coin, sides.tron, log, options)
    if (kind === 'ton') return payFromTon(record, sides.ton, log, options)
    if (kind === 'bitcoin') return payFromBitcoin(record, sides.bitcoin, log, options)
    if (kind === 'solana') {
      // Solana: NEAR Intents only, one approval in the Solana wallet.
      const { solana } = sides
      if (!solana) throw new Error('Connect a Solana wallet first')
      log('approve', `transfer ${amount} ${coin.symbol} to ${depositAddress} on Solana`)
      const send = () =>
        askSolana(
          () => solana.send({ mint: coin.address, to: depositAddress, amount, decimals: coin.decimals }),
          log,
        )
      return payFromEvmOrSolana(record, { send }, log, options)
    }
    const chainId = evmChainId(record)
    /** The token's contract; null for the chain's own coin. */
    const token = coin.address as Address | null
    if (record.provider === 'near') {
      const send = () => {
        if (record.gasless) return relayDeposit(record, chainId, token as Address, log)
        log('approve', `transfer ${amount} ${coin.symbol} to ${depositAddress} on ${CHAINS[coin.chain].name}`)
        return transferCoin({ chainId, token, to: depositAddress as Address, amount })
      }
      return payFromEvmOrSolana(record, { ready: () => ensureChain(chainId), send }, log, options)
    }
    const quote = record.bridgeQuote as ThorQuote
    if (!record.router || !record.memo) throw new Error('THORChain quote has no router or memo')
    let approval: Hash | undefined
    if (token) {
      log('approve', `allow THORChain's router to move ${amount} ${coin.symbol}`)
      approval = await approveIfNeeded({
        chainId,
        token,
        owner: stableSideOf(record),
        spender: record.router as Address,
        amount,
      })
      if (approval) log('approved', approval)
    }
    log('approve', `depositWithExpiry ${amount} to vault ${depositAddress}`)
    const hash = await thorDeposit({
      chainId,
      router: record.router as Address,
      vault: depositAddress as Address,
      token,
      amount,
      memo: record.memo,
      expiry: BigInt(quote.expiry),
    })
    log('sent', hash)
    return advance(record, 'deposit-sent', 'Deposit sent to THORChain', {
      depositTx: hash,
      approvals: record.approvals + (approval ? 2 : 1),
    })
  }

  // Reverse: everything is signed by the Bitcoin Cash wallet.
  if (!bch) throw new Error('Connect a Bitcoin Cash wallet first')
  const asset = record.bchAsset
  if (asset !== 'BCH') {
    const near =
      record.provider === 'near' ? (record.bridgeQuote as NearQuoteResponse | undefined) : undefined
    return near?.quoteRequest.swapType === 'FLEX_INPUT'
      ? sellIntoBridge(record, asset, bch, log, options)
      : sellThenBridge(record, bch, log, options)
  }
  const priced = needsNewPrice(record, options)
    ? await atPriceNow(record, amount, NOTHING_SENT, log, options)
    : record
  return sendToBridge(priced, bch, await bch.coins(), log, options)
}

/** One approval: the Cauldron sale of PUSD or MUSD pays its proceeds straight to NEAR's deposit address. */
async function sellIntoBridge(
  record: SwapRecord,
  asset: 'PUSD' | 'MUSD',
  bch: BchSide,
  log: Log,
  options: StepOptions,
): Promise<SwapRecord> {
  const amount = BigInt(record.amountIn)
  const priceNow = async (from: SwapRecord) =>
    atPriceNow(from, await saleSats(asset, amount, log), NOTHING_SENT, log, options, 'FLEX_INPUT')
  const build = async (swap: SwapRecord) => {
    const to = swap.depositAddress as string
    const { quote } = swap.bridgeQuote as NearQuoteResponse
    const trade = await prepareTokenSell({
      asset,
      amount,
      coins: await bch.coins(),
      receive: bch.receive,
      proceedsTo: to,
    })
    const paid = satsPaidTo(trade.build, to)
    // NEAR takes a deposit as small as the swap's whole slippage allows and still owes the same least, so a sale that
    // paid less would use up the room meant for the wait. Only a moment's move is let through.
    const least = lessAMoment(BigInt(quote.amountIn), swap)
    log(
      'build',
      `sale pays ${paid} sats to NEAR (needs ≥ ${least}); ${trade.build.route.pools} pools${trade.hashiPays === undefined ? '' : `; Hashi pays the ${trade.hashiPays}-sat fee`}`,
    )
    return { trade, paid, short: paid < least || paid < BigInt(quote.minAmountIn) }
  }

  let swap = needsNewPrice(record, options) ? await priceNow(record) : record
  let sale = await build(swap)
  // The pools moved since the quote: one for what they pay now.
  if (sale.short) {
    swap = await priceNow(swap)
    sale = await build(swap)
  }
  if (sale.short)
    throw new Error(
      `Cauldron's price is moving too fast for this sale. ${NOTHING_SENT} Try again in a moment.`,
    )
  log('approve', `sell ${amount} ${asset} and pay NEAR in one transaction`)
  const { trade, paid } = sale
  const signed = await signRouterBuild(
    bch.manager,
    trade.build,
    trade.owners,
    `Sell ${asset} and send to NEAR Intents`,
  )
  await stillWorthSending(swap, paid, NOTHING_SENT, log)
  const sent = await sendSigned(
    swap,
    signed,
    {
      stage: 'deposit',
      status: 'deposit-sent',
      note: 'Sale and deposit in one transaction',
      patch: { bchSats: paid.toString(), approvals: swap.approvals + 1 },
    },
    options,
  )
  log('sent', sent.bchTxid as string)
  void submitNearDeposit(sent.bchTxid as string, swap.depositAddress as string).catch(() => {})
  return sent
}

/**
 * Selling PUSD or MUSD for a stablecoin, in two approvals. First the Cauldron sale, held to the person's slippage
 * and saved the moment it is out; then the BCH it produced, sent to a bridge quoted for exactly that amount, after
 * checking the bridge still pays at least what the review promised.
 */
async function sellThenBridge(
  record: SwapRecord,
  bch: BchSide,
  log: Log,
  options: StepOptions,
): Promise<SwapRecord> {
  const asset = record.bchAsset as 'PUSD' | 'MUSD'
  let current = record

  if (!current.cauldronTxid) {
    const amount = BigInt(current.amountIn)
    const expected = BigInt(current.bchSats ?? '0') + BCH_SEND_FEE_SATS
    const floor = options.accept?.stage === 'sale' ? options.accept.floor : lessAMoment(expected, current)
    const trade = await withFloor(
      async () =>
        prepareTokenSell({
          asset,
          amount,
          coins: await bch.coins(),
          receive: bch.receive,
          proceedsTo: bch.receive.plain,
          minOutput: floor,
        }),
      (offered) =>
        new PriceMovedError(
          `Prices moved: Cauldron now gives about ${bchText(offered, 'BCH')} for your ${asset}, under the ${bchText(floor, 'BCH')} this swap allows. Nothing was sold.`,
          'sale',
          lessAMoment(offered, current),
        ),
    )
    const proceeds = satsPaidTo(trade.build, bch.receive.plain)
    log('approve', `sell ${amount} ${asset} (${trade.build.route.pools} pools) for ${proceeds} sats`)
    const signed = await signRouterBuild(bch.manager, trade.build, trade.owners, `Sell ${asset} on Cauldron`)
    current = await sendSigned(
      current,
      signed,
      {
        stage: 'sale',
        status: 'quoted',
        note: `Sold ${asset} on Cauldron`,
        patch: {
          bchSats: (proceeds - BCH_SEND_FEE_SATS).toString(),
          ...((current.saleBasis ?? current.bchSats)
            ? { saleBasis: current.saleBasis ?? current.bchSats }
            : {}),
          approvals: current.approvals + 1,
        },
      },
      options,
    )
    log('sold', current.cauldronTxid as string)
    await options.checkpoint?.(current)
  }

  let coins: WalletUtxo[]
  try {
    coins = await waitForCoin(bch, current.cauldronTxid as string)
  } catch (error) {
    // Still not in the wallet. If the network has never heard of the sale either, it may have lost a race: another
    // trade spent one of its pool coins first and was mined, so the network dropped it and nothing was sold. Only
    // proof resets the swap (the same signed sale refused for spent coins); then the next approval sells again at the
    // current price. Before, it waited here forever.
    if (!(await goneForGood(current.cauldronTxid as string, current.sentRaw, log, true))) throw error
    log('sale dropped', `${current.cauldronTxid} can never go through: nothing was sold`)
    await options.checkpoint?.(
      advance(
        without(without(current, 'cauldronTxid'), 'sentRaw'),
        'quoted',
        `The ${asset} sale did not go through`,
        // The next sale's floor comes from the reviewed amount again, not from what the dropped sale would have paid.
        current.saleBasis ? { bchSats: current.saleBasis } : {},
      ),
    )
    throw new Error(
      `Your ${asset} sale did not go through: a coin it needed was spent by another transaction now in a block (usually another trade on the same Cauldron pool). Nothing was sold; approve again to sell at the current price.`,
    )
  }
  const priced = await atPriceNow(current, BigInt(current.bchSats ?? '0'), soldFor(asset), log, options)
  return sendToBridge(priced, bch, coins, log, options)
}

const soldFor = (asset: BchAssetId) => `Your ${asset} was sold; the BCH is in your wallet.`

/** One BCH payment to the bridge (with THORChain's memo), from the person's receive address first. */
async function sendToBridge(
  record: SwapRecord,
  bch: BchSide,
  coins: WalletUtxo[],
  log: Log,
  options: StepOptions = {},
) {
  const depositAddress = record.depositAddress
  if (!depositAddress) throw new Error('No deposit address on this swap')
  const value = BigInt(record.bchSats ?? record.amountIn)
  const memo = record.provider === 'thorchain' ? record.memo : undefined
  // Gas on us: Hashi's fee coin pays the network fee when it can (its input comes last, so input 0 stays the
  // person's); otherwise the fee comes from the wallet's coins as before.
  const plan = await preparePayment({
    coins,
    payments: [{ address: depositAddress, value }],
    ...(memo ? { memo } : {}),
    // THORChain refunds to the address of input 0: make it the receive address the review names.
    first: record.addresses.bchPlain,
  })
  log(
    'approve',
    `send ${value} sats to ${depositAddress}${memo ? ` with memo ${memo}` : ''} (${plan.sponsor ? `fee ${plan.sponsor.cost} paid by Hashi` : `fee ${plan.feeSats}`})`,
  )
  const signed = await signPlanned(bch.manager, plan, `Send BCH to ${PROVIDERS[record.provider].name}`)
  await stillWorthSending(record, value, record.cauldronTxid ? soldFor(record.bchAsset) : NOTHING_SENT, log)
  const sent = await sendSigned(
    record,
    signed,
    {
      stage: 'deposit',
      status: 'deposit-sent',
      note: 'BCH deposit sent',
      patch: { approvals: record.approvals + 1 },
    },
    options,
  )
  log('sent', sent.bchTxid as string)
  if (record.provider === 'near')
    void submitNearDeposit(sent.bchTxid as string, depositAddress).catch(() => {})
  return sent
}

/** Gasless: the person signs an EIP-3009 authorisation; Hashi's relayer submits it and pays the gas. */
async function relayDeposit(record: SwapRecord, chainId: number, usdc: Address, log: Log): Promise<Hash> {
  const from = stableSideOf(record)
  const to = record.depositAddress as Address
  const value = BigInt(record.amountIn)
  const now = Math.floor(Date.now() / 1000)
  const validAfter = BigInt(now - 60)
  const validBefore = BigInt(now + GASLESS_VALIDITY_SECONDS)
  const nonce = toHex(crypto.getRandomValues(new Uint8Array(32)))
  log('approve', `sign a gasless authorisation for ${value} USDC to ${to}`)
  const auth = await signUsdcTransferAuthorization({
    chainId,
    usdc,
    from,
    to,
    value,
    validAfter,
    validBefore,
    nonce,
  }).catch((error: unknown) => {
    // Only the relayer can send it, and it has nothing yet: whatever went wrong, nothing was sent.
    throw notSent(error) ?? new WalletSignError('refused', wordsOf(error))
  })
  const response = await fetch('/api/relay', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      chainId,
      from,
      to,
      value: value.toString(),
      validAfter: validAfter.toString(),
      validBefore: validBefore.toString(),
      nonce,
      v: auth.v,
      r: auth.r,
      s: auth.s,
    }),
  })
  const body = (await response.json().catch(() => ({}))) as { hash?: Hash; error?: string }
  if (body.error) throw new WalletSignError('refused', body.error)
  // Neither a hash nor a reason: the relayer may have sent it before its answer was lost.
  if (!response.ok || !body.hash) throw new Error(`The relayer gave no answer (${response.status})`)
  log('relayed', body.hash)
  return body.hash
}

/**
 * A transaction the network has dropped: unknown to the server twice, a few seconds apart (a node keeps an
 * unconfirmed transaction for two weeks, so one that is gone was replaced by a conflicting one that was mined).
 * A server that cannot be reached answers nothing, so this is false then.
 */
async function dropped(txid: string): Promise<boolean> {
  for (let look = 0; look < 2; look++) {
    if (look) await new Promise((r) => setTimeout(r, 3_000))
    const height = await transactionHeight(txid).catch(() => 'unreachable' as const)
    if (height !== undefined) return false
  }
  return true
}

/** A deposit is checked for having been dropped only this long after it was sent (propagation takes seconds). */
const DROP_CHECK_AFTER_MS = 3 * 60_000
/** And at most this often while NEAR still waits for it (a real deposit waits two blocks there). */
const DROP_CHECK_EVERY_MS = 60_000
const dropCheckedAt = new Map<string, number>()

/** The Bitcoin Cash deposit Hashi sent has been dropped by the network (checked now and then, see above). */
async function depositDropped(record: SwapRecord, log: Log): Promise<boolean> {
  const txid = record.bchTxid
  if (record.direction !== 'out' || !txid) return false
  const sentAt = record.events.findLast((e) => e.status === 'deposit-sent')?.at ?? record.updatedAt
  const now = Date.now()
  if (now - sentAt < DROP_CHECK_AFTER_MS || now - (dropCheckedAt.get(txid) ?? 0) < DROP_CHECK_EVERY_MS)
    return false
  // Bounded: a long-running server (the MCP's) checks many swaps over its life.
  if (dropCheckedAt.size > 500) dropCheckedAt.clear()
  dropCheckedAt.set(txid, now)
  // It was out once, and the person was told so: again until the bridge would only send it back.
  return goneForGood(txid, record.sentRaw, log, !refundBegan(record))
}

/**
 * A sent transaction that can never go through. It must be unknown to the network, and then, when Hashi kept the
 * signed transaction, sent again as it is: if the network takes it, it simply goes out (no new signature); only a
 * refusal because its coins are already spent proves it dead. Without the signed copy (a swap from before it was
 * kept), being unknown twice is the only sign there is.
 */
/** Where each stage keeps its transaction's id. */
const TXID_FIELD = { sale: 'cauldronTxid', trade: 'cauldronTxid', deposit: 'bchTxid' } as const

function txidOf(raw: string) {
  return binToHex(hash256(hexToBin(raw)).reverse())
}

/** The swap once its pending send is out: the stage's txid, the signed copy kept, and where it moves on to. */
function landed(record: SwapRecord, txid: string): SwapRecord {
  const sending = record.sending as PendingSend
  return advance(without(record, 'sending'), sending.status, sending.note, {
    ...sending.patch,
    [TXID_FIELD[sending.stage]]: txid,
    sentRaw: sending.raw,
  } as Partial<SwapRecord>)
}

/**
 * Sends a wallet-signed Bitcoin Cash transaction. The signed transaction is saved with the swap first, so if the
 * answer is lost (the page closed, the connection dropped, the outcome unknown) the next approval settles this one
 * instead of asking the wallet for another: a lost answer can never become a second payment.
 */
async function sendSigned(
  record: SwapRecord,
  signed: string,
  next: Omit<PendingSend, 'raw'>,
  options: StepOptions,
): Promise<SwapRecord> {
  const pending: SwapRecord = { ...record, updatedAt: Date.now(), sending: { ...next, raw: signed } }
  await options.checkpoint?.(pending)
  try {
    // A bridge payment goes out only while its quote is good (checked after the save, right before sending).
    if (next.stage === 'deposit') stillOpen(record)
    if (next.stage !== 'trade') await options.beforeBroadcast?.(next.stage, signed, record)
    return landed(pending, await broadcast(signed))
  } catch (error) {
    // Unknown only after a lost answer: then the save stays, and the next approval settles it. Any other failure
    // (the deadline, no server reached, one server's refusal of the only attempt) means it went nowhere.
    if (!(error instanceof BroadcastRefused && error.uncertain)) await options.checkpoint?.(record)
    throw error
  }
}

/**
 * Settles a send whose answer was lost. On the network already: the swap moves on as if the answer had come. Not
 * there: the same transaction is sent again; refused because its coins are spent, it never went out, and the swap
 * carries on to a new approval. Anything less certain stops here: nothing new is signed while the outcome is unknown.
 */
/** Waiting on proof: what the person reads while a send's outcome stays open. */
const UNCONFIRMED =
  "Hashi can't confirm yet whether your last payment went out: the network hasn't seen it, and nothing proves it never will. Your approval stays saved and nothing new is signed; check again in a few minutes."

/** Never seen, and no longer worth sending. A new swap spends the same coins, which also proves this one dead. */
const TOO_OLD =
  "The network hasn't seen your last payment, and its price is too old to send it now. Check your wallet: if the coins are still there, start a new swap. If the payment does show up, this swap carries on by itself."

/**
 * Settles a send whose answer was lost. On the network: the swap moves on as if the answer had come. Proven dead
 * (a coin it spends was spent by another confirmed transaction): it never went out, and the swap carries on to a
 * new approval. Otherwise the same transaction is sent again, unless it pays a bridge at a price now too old; if it
 * is refused without proof, the outcome stays open. Nothing new is ever signed while it is open.
 */
export async function settlePending(record: SwapRecord, options: StepOptions, log: Log): Promise<SwapRecord> {
  const sending = record.sending
  if (!sending) return record
  if (sending.outside) return settleOutside(record, options, log)
  const txid = txidOf(sending.raw)
  const height = await transactionHeight(txid).catch(() => null)
  if (height === null)
    throw new Error(
      'Hashi cannot reach the Bitcoin Cash network to check your last approval yet. Try again in a moment; nothing new will be signed.',
    )
  if (height === undefined) {
    const dead = await conflictConfirmed(sending.raw)
    if (dead === true) {
      log('never sent', `${txid}: a coin it needed was spent by another confirmed transaction`)
      const cleared = withoutSending(record)
      await options.checkpoint?.(cleared)
      return cleared
    }
    if (sending.stage === 'deposit' && !(await mayResend(record, log))) throw new Error(TOO_OLD)
    try {
      await broadcast(sending.raw)
      log('sent again', `${txid}: the answer was lost; the same transaction is out now`)
    } catch {
      throw new Error(UNCONFIRMED)
    }
  } else log('found', `${txid}: the answer was lost, but it went out`)
  const done = landed(record, txid)
  await options.checkpoint?.(done)
  return done
}

/**
 * A sent transaction that can never go through: unknown to the network, and a coin it spends was spent by another
 * confirmed transaction. Without that proof (or without the signed copy, on a swap from before it was kept) it is
 * never called dead: the same transaction is sent again where it may be, and the swap keeps waiting.
 */
async function goneForGood(
  txid: string,
  raw: string | undefined,
  log: Log,
  mayResend: boolean,
): Promise<boolean> {
  if (!raw || !(await dropped(txid))) return false
  const dead = await conflictConfirmed(raw)
  if (dead === true) return true
  if (dead === false && mayResend) {
    await broadcast(raw)
      .then(() => log('sent again', `${txid} had dropped out of the network's view; it is out again`))
      .catch(() => {})
  }
  return false
}

async function waitForCoin(bch: BchSide, txid: string): Promise<WalletUtxo[]> {
  const started = Date.now()
  while (Date.now() - started < SEEN_TIMEOUT_MS) {
    const coins = await bch.coins()
    if (coins.some((c) => c.txid === txid)) return coins
    await new Promise((r) => setTimeout(r, 2_000))
  }
  throw new Error('The sale has not appeared yet; resume this swap in a moment to send the BCH on')
}

/** What the bridge said at a status check, for the tracker's live progress (features/activity/progress.ts). */
export interface BridgeReading {
  at: number
  near?: {
    status: string
    updatedAt: number
    /** NEAR has begun sending the deposit back, though its status still says it is processing. */
    returning?: boolean
    /** Past NEAR's estimate: the price now is under the least the swap may pay, so nobody can fill it. */
    priceShort?: boolean
  }
  thor?: {
    observed: boolean
    confirmed: boolean
    confirmSecondsLeft?: number
    swapped: boolean
    outboundSecondsLeft?: number
    sent: boolean
  }
}

/** One status check with the bridge. Returns the same record when nothing changed. */
export async function checkBridge(
  record: SwapRecord,
  log: Log,
  onReading?: (reading: BridgeReading) => void,
): Promise<SwapRecord> {
  if (record.provider === 'cauldron') return record
  const forward = record.direction === 'in'
  // A swap contract's own coins are the surest sign the BCH arrived: the chain, not the bridge's status page. Only
  // an amount near what the bridge promised counts (half of it), so dust someone sends there is not taken for it.
  if (record.arrival && tradesOnArrival(record)) {
    const landed = (await listUnspent(record.arrival.address)).filter(
      (c) => !c.token && c.value >= ARRIVAL_MIN_COIN_SATS,
    )
    const [first] = landed
    const sats = landed.reduce((sum, c) => sum + c.value, 0n)
    if (first && sats * 2n >= BigInt(record.arrival.terms.rateDen)) {
      log('bridge', `${sats} sats at the swap contract (${first.txid})`)
      return advance(record, 'bch-arrived', 'BCH arrived at the swap contract', {
        bchTxid: first.txid,
        bchSats: sats.toString(),
      })
    }
  }
  if (record.provider === 'near') {
    if (!record.depositAddress) return record
    // Plain BCH to the person's own address: the chain is read alongside NEAR, whose status only names the payout
    // once it is in a block (lib/engine/payout.ts). The first read is the snapshot of the coins already there.
    const coins = watchesPayout(record) ? await payoutCoins(record.addresses.bchPlain) : undefined
    const current = coins && !record.bchBefore ? { ...record, bchBefore: coins.map(coinKey) } : record
    const payoutIfLanded = (deposited?: string) => {
      const coin = coins && findPayout(current, coins, deposited)
      return coin ? payoutArrived(current, coin, log) : undefined
    }
    let status: NearStatusResponse
    try {
      status = await getNearStatus(record.depositAddress)
    } catch (error) {
      // NEAR out of reach (a phone suspends a hidden page's network, say): the chain may still show the BCH.
      const done = payoutIfLanded()
      if (done) return done
      throw error
    }
    const details = status.swapDetails
    const depositTx = details.originChainTxHashes[0]?.hash
    const changedAt = Date.parse(status.updatedAt)
    const updatedAt = Number.isFinite(changedAt) ? changedAt : Date.now()
    if (onReading) {
      const processing = status.status === 'PROCESSING'
      const returning = processing && comingBack(status)
      const priceShort =
        processing && unfilled(status) ? waitsOnPrice(current, updatedAt, details.depositedAmount) : undefined
      onReading({
        at: Date.now(),
        near: {
          status: status.statusText,
          updatedAt,
          ...(returning ? { returning } : {}),
          ...(priceShort === undefined ? {} : { priceShort }),
        },
      })
    }
    // Sent from outside Hashi: the first sign of the deposit is NEAR no longer waiting for one.
    if (current.status === 'quoted') {
      if (status.status === 'PENDING_DEPOSIT') return current
      const tx = details.originChainTxHashes[0]?.hash
      log('bridge', `NEAR saw the deposit${tx ? ` ${tx}` : ''}: ${status.statusText}`)
      return advance(
        current,
        'deposit-sent',
        'NEAR Intents received your deposit',
        tx ? { depositTx: tx } : {},
      )
    }
    // Sent from Hashi and still unseen by NEAR: a Cauldron sale paying NEAR can lose a race for a pool coin after a
    // server took it (another trade spending the same coin is mined first), and the network then drops it. Once the
    // network does not know the transaction minutes later, nothing was sent: the swap goes back to its approval
    // instead of waiting for a block that will never come.
    if (status.status === 'PENDING_DEPOSIT' && (await depositDropped(current, log))) {
      log('deposit dropped', `${current.bchTxid} is unknown to the network: nothing was sent`)
      const asset = current.bchAsset
      return advance(
        without(without(current, 'bchTxid'), 'sentRaw'),
        'quoted',
        asset === 'BCH'
          ? 'Your BCH payment did not go out: a coin it needed was spent by another transaction, now in a block. Approve again.'
          : `Your ${asset} sale did not go through: a coin it needed was spent by another transaction now in a block (usually another trade on the same Cauldron pool). Nothing was sold; approve again.`,
      )
    }
    if (status.status !== 'SUCCESS' && status.status !== 'REFUNDED' && status.status !== 'FAILED') {
      const done = payoutIfLanded(details.depositedAmount)
      if (done) return done
    }
    switch (status.status) {
      case 'SUCCESS': {
        const out = details.destinationChainTxHashes[0]?.hash
        log('bridge', `NEAR SUCCESS; payout ${out ?? '?'} (${details.amountOut ?? '?'})`)
        if (forward) {
          return advance(current, current.bchAsset === 'BCH' ? 'completed' : 'bch-arrived', 'BCH delivered', {
            ...(out ? { bchTxid: out } : {}),
            ...(details.amountOut ? { bchSats: details.amountOut } : {}),
            ...(details.amountOut && current.bchAsset === 'BCH' ? { receivedAmount: details.amountOut } : {}),
          })
        }
        return advance(current, 'completed', `${current.stable?.symbol ?? 'Coin'} delivered`, {
          ...(out ? { payoutTx: out } : {}),
          ...(details.amountOut ? { receivedAmount: details.amountOut } : {}),
        })
      }
      case 'REFUNDED':
        log('bridge', `NEAR REFUNDED: ${details.refundReason ?? 'no reason given'}`)
        return advance(current, 'refunded', refundWords(details.refundReason), {
          ...refundTxOf(current, details.destinationChainTxHashes[0]?.hash),
          ...(details.refundedAmount ? { refundedAmount: details.refundedAmount } : {}),
        })
      case 'FAILED':
        log('bridge', 'NEAR FAILED')
        return advance(current, 'failed', 'NEAR Intents reported a failure')
      case 'PROCESSING':
        return current.status === 'bridging'
          ? current
          : advance(current, 'bridging', 'NEAR Intents is swapping', {
              // Found at its address after a lost answer, the deposit has no transaction yet: NEAR names it.
              ...(forward && !current.depositTx && depositTx ? { depositTx } : {}),
            })
      case 'INCOMPLETE_DEPOSIT':
        log('bridge', `NEAR INCOMPLETE_DEPOSIT (deposited ${details.depositedAmount ?? '?'})`)
        return current
      case 'UNKNOWN':
        // A status NEAR added after Hashi was written: keep waiting for one Hashi knows, and say which it was.
        log('bridge', `NEAR reports "${status.statusText}", a status Hashi does not know yet; still waiting`)
        return current
      default:
        return current
    }
  }

  const inbound = forward ? record.depositTx : record.bchTxid
  if (!inbound) return record
  const status = await getThorStatus(inbound as Hash)
  const stages = status.stages
  const counting = stages.inbound_confirmation_counted
  const delay = stages.outbound_delay
  onReading?.({
    at: Date.now(),
    thor: {
      observed: Boolean(stages.inbound_observed?.completed),
      // Small deposits skip the confirmation stage: then being observed is enough.
      confirmed: counting ? Boolean(counting.completed) : Boolean(stages.inbound_observed?.completed),
      ...(counting && !counting.completed && counting.remaining_confirmation_seconds !== undefined
        ? { confirmSecondsLeft: counting.remaining_confirmation_seconds }
        : {}),
      swapped: Boolean(stages.swap_finalised?.completed),
      ...(delay && !delay.completed && delay.remaining_delay_seconds !== undefined
        ? { outboundSecondsLeft: delay.remaining_delay_seconds }
        : {}),
      sent: Boolean(stages.outbound_signed?.completed),
    },
  })
  const out = status.out_txs?.[0]
  if (out?.id) {
    const refund = status.planned_out_txs?.some((p) => p.refund)
    if (refund) return advance(record, 'refunded', 'Refunded by THORChain', { payoutTx: out.id })
    log('bridge', `THORChain out ${out.id}`)
    if (forward) {
      return advance(record, record.bchAsset === 'BCH' ? 'completed' : 'bch-arrived', 'BCH delivered', {
        bchTxid: out.id.toLowerCase(),
      })
    }
    return advance(record, 'completed', `${record.stable?.symbol ?? 'Coin'} delivered`, { payoutTx: out.id })
  }
  if (status.stages.inbound_observed?.completed && record.status !== 'bridging') {
    return advance(record, 'bridging', 'THORChain saw the deposit')
  }
  return record
}

/**
 * Forward with PUSD or MUSD: swap the BCH that just arrived on Cauldron, then the swap is done. Built with the
 * review's "at least" as its floor, so the whole swap keeps that promise.
 */
export async function finishOnCauldron(
  record: SwapRecord,
  bch: BchSide,
  log: Log,
  options: StepOptions = {},
): Promise<SwapRecord> {
  // A trade whose answer was lost comes first: found or sent again as it is, never signed anew.
  if (record.sending) {
    record = await settlePending(record, options, log)
    if (record.status === 'completed') return record
  }
  if (record.bchAsset === 'BCH') return advance(record, 'completed', 'BCH delivered')
  const asset = record.bchAsset
  const txid = record.bchTxid?.toLowerCase()
  const arrived = (await bch.coins()).filter(
    (c) => !c.token && c.txid.toLowerCase() === txid && c.address.plain === record.addresses.bchPlain,
  )
  const holder = arrived[0]?.address
  if (!holder) throw new Error('The bridged BCH is not visible in the wallet yet')
  const total = arrived.reduce((sum, c) => sum + c.value, 0n)
  const floor =
    options.accept?.stage === 'cauldron'
      ? options.accept.floor
      : record.quoted
        ? BigInt(record.quoted.minAmountOut)
        : undefined
  const trade = await withFloor(
    () =>
      prepareTokenBuy({
        asset,
        coins: arrived,
        receive: holder,
        ...(floor === undefined ? {} : { minOutput: floor }),
      }),
    (offered) =>
      new PriceMovedError(
        `Prices moved: Cauldron now gives about ${bchText(offered, asset)} for this BCH, under the ${bchText(floor ?? 0n, asset)} you accepted. The BCH stays in your wallet until you choose.`,
        'cauldron',
        lessSlippage(offered, record),
      ),
  )
  log(
    'build',
    `buy ${asset} with ${total} sats: ${trade.build.route.pools} pools, expect ${trade.build.expected_output}`,
  )
  log('approve', `swap the arrived BCH for ${asset}`)
  const signed = await signRouterBuild(bch.manager, trade.build, trade.owners, `Swap your BCH for ${asset}`)
  const done = await sendSigned(
    record,
    signed,
    {
      stage: 'trade',
      status: 'completed',
      note: `Swapped into ${asset}${options.accept ? ' at the new price you accepted' : ''}`,
      patch: { receivedAmount: trade.build.expected_output, approvals: record.approvals + 1 },
    },
    options,
  )
  log('sent', done.cauldronTxid as string)
  return done
}

/**
 * A swap that stays on Bitcoin Cash: one Cauldron trade from the person's own coins, signed once in the Bitcoin
 * Cash wallet. It settles in that one transaction, at the built price or not at all, so it is done once broadcast.
 */
async function tradeOnCauldron(
  record: SwapRecord,
  bch: BchSide,
  log: Log,
  options: StepOptions,
): Promise<SwapRecord> {
  const from = record.bchFrom
  const to = record.bchAsset
  if (!from || from === to) throw new Error('This swap has nothing to trade')
  const amount = BigInt(record.amountIn)
  const coins = await bch.coins()
  const minOutput =
    options.accept?.stage === 'cauldron'
      ? options.accept.floor
      : record.quoted
        ? BigInt(record.quoted.minAmountOut)
        : undefined
  const floor = minOutput === undefined ? {} : { minOutput }
  const trade = await withFloor(
    () =>
      from === 'BCH'
        ? prepareBchBuy({
            asset: to as 'PUSD' | 'MUSD',
            amountSats: amount,
            coins,
            receive: bch.receive,
            ...floor,
          })
        : to === 'BCH'
          ? prepareTokenSell({
              asset: from,
              amount,
              coins,
              receive: bch.receive,
              proceedsTo: bch.receive.plain,
              ...floor,
            })
          : prepareTokenSwap({ from, to, amount, coins, receive: bch.receive, ...floor }),
    (offered) =>
      new PriceMovedError(
        `Prices moved: Cauldron now gives about ${bchText(offered, to)}, under the ${bchText(minOutput ?? 0n, to)} you accepted. Nothing has left your wallet.`,
        'cauldron',
        lessSlippage(offered, record),
      ),
  )
  log(
    'build',
    `${amount} ${from} → ${to}: ${trade.build.route.pools} pools, expect ${trade.build.expected_output}, ${trade.hashiPays === undefined ? `miner fee ${trade.build.miner_fee_sats} sats` : `fee ${trade.hashiPays} sats paid by Hashi`}`,
  )
  log('approve', `swap ${from} for ${to} on Cauldron`)
  const signed = await signRouterBuild(
    bch.manager,
    trade.build,
    trade.owners,
    `Swap ${from} for ${to} on Cauldron`,
  )
  // Selling for BCH: what arrives is the proceeds paid to the wallet; buying a token: the tokens the build sends.
  const received =
    to === 'BCH' ? satsPaidTo(trade.build, bch.receive.plain) : BigInt(trade.build.expected_output)
  const done = await sendSigned(
    record,
    signed,
    {
      stage: 'trade',
      status: 'completed',
      note: `Swapped ${from} into ${to} on Cauldron${options.accept ? ' at the new price you accepted' : ''}`,
      patch: { receivedAmount: received.toString(), approvals: record.approvals + 1 },
    },
    options,
  )
  log('sent', done.cauldronTxid as string)
  return done
}

/** What the person (or the poller) does next. */
export function nextStep(record: SwapRecord): 'deposit' | 'wait' | 'finish' | 'done' {
  switch (record.status) {
    case 'quoted':
      // Sent by the person from outside Hashi: nothing to ask a wallet, only NEAR to watch.
      return record.selfSend ? 'wait' : 'deposit'
    case 'deposit-sent':
    case 'bridging':
      return 'wait'
    case 'bch-arrived':
      return 'finish'
    default:
      return 'done'
  }
}
