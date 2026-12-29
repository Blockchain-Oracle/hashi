import type { Address } from 'viem'
import { WalletSignError } from '@/lib/bch/ask-wallet'
import { bitcoinKnows, bitcoinPaymentTo, broadcastBitcoin } from '@/lib/bitcoin/api'
import { OUTSIDE_COINS, type OutsideCoin } from '@/lib/constants/assets'
import { CHAINS } from '@/lib/constants/chains'
import { TRON_FEE_LIMIT_SUN } from '@/lib/constants/fees'
import {
  ASKED_CHECK_MS,
  ASKED_LOOK_MS,
  ASKED_MARGIN_MS,
  ASKED_SEEN_MS,
  BITCOIN_ASKED_MS,
  EVM_SOLANA_ASKED_MS,
  TON_PAYMENT_LIFE_MS,
  TRON_PAYMENT_LIFE_MS,
  TRON_SEEN_MS,
} from '@/lib/constants/limits'
import { heldAt, inFlight } from '@/lib/evm/actions'
import { formatAmount, shortAddress } from '@/lib/format'
import { getNearStatus, mayBePaid, submitNearDeposit } from '@/lib/providers/near'
import { saidNo, wordsOf } from '@/lib/said-no'
import { getLamports, getSplBalance } from '@/lib/solana/rpc'
import { tonPaymentTo } from '@/lib/ton/api'
import { broadcastTron, latestBlock, tronFate } from '@/lib/tron/node'
import {
  buildTronPayment,
  OtherAccountError,
  signedTronHex,
  type TronTransaction,
} from '@/lib/tron/transaction'
import { quoteDeadline } from './expiry'
import type { Log, StepOptions } from './runner'
import { advance, isAsked, type OutsideSend, type SwapRecord, without, withoutSending } from './swap'
import { PROVIDERS } from './types'

/**
 * Deposits from wallets outside Bitcoin Cash. The swap is saved before anything can go out, so a lost answer is
 * settled and never paid twice. Two kinds of wallet:
 *
 *   signs only (Tron, some Bitcoin wallets): Hashi keeps the signed payment and sends it. Lost: the same one is found,
 *   sent again, or proven dead.
 *   signs and sends (EVM, Solana, TON, most Bitcoin wallets): only the swap's own deposit address can say. Lost: that address is
 *   watched until the request has run out, and the wallet is asked again only after that. Neither that nor a "no" is
 *   proof (a Bitcoin wallet's window still pays when it is approved an hour later, and OKX's TON wallet has answered no
 *   to a payment it sent), so once a wallet was asked the address is read before every new ask, and each minute between.
 *
 * EVM and Solana come here only through NEAR, whose deposit address is this swap's alone. THORChain's vault is everyone's,
 * so a payment there can't be told apart without its transaction.
 */

interface Side {
  /** The wallet's own name, for messages. */
  name: string
  /** The account it is on right now. */
  address: string
}

export interface TronSide extends Side {
  /** Resolves to the signature alone. */
  sign: (transaction: TronTransaction) => Promise<string>
}

/** A wallet that sends by itself; `until` is when its request runs out. Resolves to the transaction, when it says. */
export interface AskedSide extends Side {
  /** Throws when the wallet would pay from another account or network. Checked before it is asked for anything. */
  ready?: () => Promise<void>
  /**
   * EVM and Solana wallets: a plain no is quick to check, so the next try need not wait to see whether it paid; and the request stays
   * open as long as the page does, so the page waits for its answer until the quote runs out.
   */
  steady?: true
  send: (payment: {
    token: string | null
    to: string
    amount: bigint
    until: number
  }) => Promise<string | undefined>
}

export type BitcoinSide =
  | AskedSide
  | (Side & {
      /** Builds the payment and has the wallet sign it: Hashi sends it. */
      signPayment: (payment: { to: string; amount: bigint }) => Promise<{ hex: string; txid: string }>
    })

export const RAN_OUT = 'The quote ran out while your wallet was signing. Nothing was sent: start a new swap.'
const CLOSED = 'You cancelled this swap. Nothing was sent.'
const WINDOW_SHUT =
  'Your wallet closed before it answered. If you approved, Hashi finds the payment; it looks before it asks again.'
const IN_FLIGHT =
  'Your wallet has a transaction still waiting for the network, and it may be this payment. Nothing new was asked. Try again once it is through.'
/** Whether an error leaves open that the payment went out, so nothing on screen says it did not. */
export const mayHavePaid = (message: string) => message === WINDOW_SHUT || message === IN_FLIGHT
/** What the person reads while a payment's outcome is open. The swap's own headline says it too. */
export const STILL_OPEN =
  "Hashi can't tell yet whether your payment went out. It keeps checking, and nothing new is asked until it knows."

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function coinOf(record: SwapRecord): OutsideCoin {
  const coin = OUTSIDE_COINS.find(
    (c) => c.chain === record.stable?.chain && c.symbol === record.stable.symbol,
  )
  if (!coin) throw new Error('This swap has no coin on another chain')
  return coin
}

function depositTo(record: SwapRecord): string {
  if (!record.depositAddress) throw new Error('No deposit address on this swap')
  return record.depositAddress
}

/** Past this quote's own time: the bridge would send the payment back. */
function tooLate(record: SwapRecord): boolean {
  return Date.now() >= (quoteDeadline(record) ?? Number.POSITIVE_INFINITY)
}

/** The account that pays is the one the review named: the bridge refunds there. */
function onAccount(record: SwapRecord, side: Side) {
  const owner = record.addresses.stableSide
  if (!owner || side.address === owner) return
  throw new WalletSignError(
    'refused',
    `${side.name} is on another account now. Switch it back to ${shortAddress(owner)}, then try again. Nothing was sent.`,
  )
}

/** The swap with its payment about to go out. */
function pendingDeposit(record: SwapRecord, raw: string, outside: OutsideSend): SwapRecord {
  return {
    ...record,
    // A check that began before this must not overwrite it (persistChecked in features/activity/store.ts).
    updatedAt: Date.now(),
    sending: {
      stage: 'deposit',
      raw,
      status: 'deposit-sent',
      note: `Deposit sent to ${PROVIDERS[record.provider].name}`,
      patch: { approvals: record.approvals + 1 },
      outside,
    },
  }
}

/** The swap once its payment is out. */
function landed(record: SwapRecord, txid: string | undefined): SwapRecord {
  const { sending } = record
  if (!sending) return record
  if (txid && record.provider === 'near') void submitNearDeposit(txid, depositTo(record)).catch(() => {})
  return advance(without(record, 'sending'), sending.status, sending.note, {
    ...sending.patch,
    ...(txid ? { depositTx: txid } : {}),
  })
}

/** Saved only while the swap is still open: one closed meanwhile must not come back as unpaid. */
async function save(record: SwapRecord, options: StepOptions) {
  if (!options.ended?.()) await options.checkpoint?.(record)
}

/** Tron: Hashi writes the payment, the wallet signs it, Hashi sends it. */
export async function payFromTron(
  record: SwapRecord,
  coin: OutsideCoin,
  tron: TronSide | undefined,
  log: Log,
  options: StepOptions,
): Promise<SwapRecord> {
  if (!tron) throw new Error('Connect a Tron wallet first')
  onAccount(record, tron)
  const to = depositTo(record)
  const amount = BigInt(record.amountIn)
  const memo = record.provider === 'thorchain' ? record.memo : undefined
  if (record.provider === 'thorchain' && !memo) throw new Error('THORChain quote has no memo')
  const block = await latestBlock()
  const expires = Math.min(block.at + TRON_PAYMENT_LIFE_MS, quoteDeadline(record) ?? Number.POSITIVE_INFINITY)
  const transaction = buildTronPayment({
    owner: tron.address,
    to,
    token: coin.address,
    amount,
    ...(memo ? { memo } : {}),
    block,
    now: block.at,
    expiration: expires,
    feeLimit: TRON_FEE_LIMIT_SUN,
  })
  log('approve', `transfer ${amount} ${coin.symbol} to ${to} on Tron${memo ? ` with memo ${memo}` : ''}`)
  const signature = await tron.sign(transaction)
  const raw = await signedTronHex(transaction, signature).catch((error: unknown) => {
    if (!(error instanceof OtherAccountError)) throw error
    throw new WalletSignError(
      'refused',
      `${tron.name} signed with another account or changed the payment. Nothing was sent.`,
      error.message,
    )
  })
  if (options.ended?.()) throw new Error(CLOSED)
  if (tooLate(record)) throw new Error(RAN_OUT)
  if (Date.now() >= expires)
    throw new Error('Your approval came too late for Tron to take the payment. Nothing was sent. Try again.')
  const pending = pendingDeposit(record, raw, { kind: 'tron', txid: transaction.txID, expires })
  await options.checkpoint?.(pending)
  const sent = await broadcastTron(raw)
  if (sent.state === 'refused') {
    await options.checkpoint?.(record)
    throw new Error(`Tron refused the payment: ${sent.reason}. Nothing was sent.`)
  }
  if (sent.state === 'unknown') throw new Error(STILL_OPEN)
  log('sent', transaction.txID)
  const until = Date.now() + TRON_SEEN_MS
  while (Date.now() < until) {
    await sleep(3_000)
    const fate = await tronFate(transaction.txID, expires).catch(() => 'open' as const)
    if (fate === 'failed') return tronFailed(pending, options)
    if (fate === 'done') return landed(pending, transaction.txID)
  }
  // A server took it, but no block shows it yet: it can still fail there (too little TRX), with the coins never gone.
  throw new Error(STILL_OPEN)
}

/** In a block, but the coins did not move: usually too little TRX for the token's fee. */
async function tronFailed(record: SwapRecord, options: StepOptions): Promise<never> {
  await options.checkpoint?.(withoutSending(record))
  const limit = formatAmount(TRON_FEE_LIMIT_SUN, 6, 0)
  throw new Error(
    `The payment failed on Tron, so your ${coinOf(record).symbol} is still in your wallet. It can need up to ${limit} TRX for the fee.`,
  )
}

/** TON: GRAM or a token, sent by the wallet. */
export async function payFromTon(
  record: SwapRecord,
  ton: AskedSide | undefined,
  log: Log,
  options: StepOptions,
): Promise<SwapRecord> {
  if (!ton) throw new Error('Connect a TON wallet first')
  return payByAsking(record, ton, TON_PAYMENT_LIFE_MS, log, options)
}

export async function payFromBitcoin(
  record: SwapRecord,
  bitcoin: BitcoinSide | undefined,
  log: Log,
  options: StepOptions,
): Promise<SwapRecord> {
  if (!bitcoin) throw new Error('Connect a Bitcoin wallet first')
  if ('send' in bitcoin) return payByAsking(record, bitcoin, BITCOIN_ASKED_MS, log, options)
  onAccount(record, bitcoin)
  const to = depositTo(record)
  const amount = BigInt(record.amountIn)
  log('approve', `sign a payment of ${amount} sats to ${to}`)
  const { hex, txid } = await bitcoin.signPayment({ to, amount })
  if (options.ended?.()) throw new Error(CLOSED)
  if (tooLate(record)) throw new Error(RAN_OUT)
  const pending = pendingDeposit(record, hex, { kind: 'bitcoin', txid })
  await options.checkpoint?.(pending)
  const sent = await broadcastBitcoin(hex)
  if (sent.state === 'unknown') throw new Error(STILL_OPEN)
  if (sent.state !== 'sent') {
    await options.checkpoint?.(record)
    throw new Error(`Bitcoin refused the payment: ${sent.reason}. Nothing was sent.`)
  }
  log('sent', txid)
  return landed(pending, txid)
}

/**
 * EVM or Solana, through NEAR: the wallet sends by itself (or signs, for the gasless relayer). `send` resolves to the
 * transaction. The account is not checked here: the refund goes to the review's address, whichever account paid.
 */
export async function payFromEvmOrSolana(
  record: SwapRecord,
  wallet: { ready?: () => Promise<void>; send: () => Promise<string> },
  log: Log,
  options: StepOptions,
): Promise<SwapRecord> {
  const { ready } = wallet
  const side: AskedSide = {
    name: `your ${CHAINS[coinOf(record).chain].name} wallet`,
    address: record.addresses.stableSide ?? '',
    steady: true,
    ...(ready ? { ready } : {}),
    send: () =>
      wallet.send().catch((error: unknown) => {
        throw notSent(error) ?? error
      }),
  }
  return payByAsking(record, side, EVM_SOLANA_ASKED_MS, log, options)
}

/** Answers that come before anything is sent: no such account or network, bad request, a simulation that failed. */
const NOT_SENT_CODES = new Set([4100, 4200, 4902, -32601, -32602])
const NOT_SENT_NAMES = /^(Connector\w*|ChainMismatch|AccountNotFound)Error$/
/** The wallet's own words. "Reverted" alone is no proof: viem says it of any internal error a wallet answers with. */
const NOT_SENT_WORDS = /simulation failed|execution reverted/i
/** Coinbase's and Base's wallets answer with a no's code and these words when their window closes, approved or not. */
const WINDOW_CLOSED = /^request rejected\.?$/i
/** Solana's word for a payment that is already in. */
const ALREADY_IN = /already been processed/i
const TOO_LITTLE = /insufficient (funds|balance|lamports)|exceeds (the )?balance/i

/**
 * An EVM or Solana wallet's error as an answer: it said no, or it could not send. Undefined when the error proves
 * neither (its answer was lost, say), so the payment may be out.
 */
export function notSent(error: unknown): WalletSignError | undefined {
  if (error instanceof WalletSignError) return error
  if (says(error, ALREADY_IN)) return undefined
  if (says(error, WINDOW_CLOSED)) return new WalletSignError('refused', WINDOW_SHUT, wordsOf(error))
  if (saidNo(error))
    return new WalletSignError('declined', 'You declined in your wallet. Nothing was sent.', wordsOf(error))
  for (let at = error, depth = 0; at && typeof at === 'object' && depth < 6; depth++) {
    const { code, name, cause } = at as { code?: unknown; name?: unknown; cause?: unknown }
    const words = wordsOf(at)
    if (TOO_LITTLE.test(words))
      return new WalletSignError('refused', 'Not enough balance (or gas) for this deposit.', words)
    if (NOT_SENT_CODES.has(code as number) || NOT_SENT_NAMES.test(`${name}`) || NOT_SENT_WORDS.test(words)) {
      const { shortMessage } = error as { shortMessage?: unknown }
      return new WalletSignError(
        'refused',
        typeof shortMessage === 'string' ? shortMessage : wordsOf(error),
        words,
      )
    }
    at = cause
  }
  return undefined
}

/** Whether an error, or one it wraps, says this. */
function says(error: unknown, words: RegExp): boolean {
  for (let at = error, depth = 0; at && depth < 6; depth++) {
    if (words.test(wordsOf(at))) return true
    at = (at as { cause?: unknown }).cause
  }
  return false
}

/** Asks a wallet that sends by itself, once its last request is known not to have paid. */
async function payByAsking(
  record: SwapRecord,
  side: AskedSide,
  life: number,
  log: Log,
  options: StepOptions,
): Promise<SwapRecord> {
  onAccount(record, side)
  const { address: token } = coinOf(record)
  const to = depositTo(record)
  await side.ready?.()
  if (record.askedAt !== undefined) {
    const wait = record.askedAt + ASKED_LOOK_MS - Date.now()
    if (wait > 0) await sleep(wait)
    const before = await landedIfPaid(record, log)
    if (before) return before
    if (await onItsWay(record)) throw new Error(IN_FLIGHT)
    await side.ready?.()
  }
  const closes = quoteDeadline(record) ?? Number.POSITIVE_INFINITY
  const until = Math.min(Date.now() + life, closes)
  const pending = pendingDeposit(record, '', { kind: 'asked', until: until + ASKED_MARGIN_MS })
  await options.checkpoint?.(pending)
  log('approve', `ask ${side.name} to send ${record.amountIn} ${record.stable?.symbol} to ${to}`)
  let txid: string | undefined
  try {
    const answer = side.send({ token, to, amount: BigInt(record.amountIn), until })
    const first = await answerOrPayment(answer, record, (side.steady ? closes : until) + ASKED_MARGIN_MS)
    if (first.seen) return landed(pending, first.txid)
    txid = first.txid
  } catch (error) {
    // The wallet answered, and it was not a yes. Anything else (its answer lost, the page reloaded) stays open.
    if (error instanceof WalletSignError && (error.problem === 'declined' || error.problem === 'refused')) {
      // After a plain no the address is still read before the next ask, only without the wait for a payment to show.
      const final = side.steady && error.problem === 'declined'
      const askedAt = Date.now() - (final ? ASKED_LOOK_MS : 0)
      await save({ ...record, updatedAt: Date.now(), askedAt }, options)
      throw error
    }
    throw new WalletSignError('unreachable', STILL_OPEN, wordsOf(error))
  }
  log('sent', txid ?? `${side.name} says it sent the payment`)
  const seenBy = Date.now() + ASKED_SEEN_MS
  while (!txid && Date.now() < seenBy) {
    await sleep(4_000)
    const paid = await paidDeposit(record).catch(() => undefined)
    if (paid) return landed(pending, paid.txid)
  }
  if (!txid) throw new Error(STILL_OPEN)
  return landed(pending, txid)
}

/**
 * The wallet's answer, or the payment itself when that shows first: a phone's answer can get lost after it paid. A
 * request nobody answers is over once it can no longer pay.
 */
async function answerOrPayment(
  answer: Promise<string | undefined>,
  record: SwapRecord,
  over: number,
): Promise<{ txid?: string | undefined; seen: boolean }> {
  let answered = false
  const watch = (async () => {
    while (true) {
      await sleep(ASKED_CHECK_MS)
      if (answered) return { seen: false }
      const paid = await paidDeposit(record).catch(() => undefined)
      if (paid) return { ...paid, seen: true }
      if (Date.now() > over) throw new Error('the wallet never answered')
    }
  })()
  // Once the wallet has answered, what the watch says no longer matters.
  watch.catch(() => {})
  try {
    return await Promise.race([answer.then((txid) => ({ txid, seen: false })), watch])
  } finally {
    answered = true
  }
}

/**
 * Whether this swap's deposit address was paid, read from the network itself and from NEAR. Undefined only when the
 * network answered and shows nothing; it throws when it cannot tell.
 */
async function paidDeposit(record: SwapRecord): Promise<{ txid?: string } | undefined> {
  const { kind } = CHAINS[coinOf(record).chain]
  const listsPayments = kind === 'ton' || kind === 'bitcoin'
  const to = depositTo(record)
  // Someone's dust is not the payment.
  const least = BigInt(record.amountIn) / 2n
  const [shown, near] = await Promise.allSettled([
    listsPayments ? paymentTo(record, to, least) : holds(record, to, least),
    getNearStatus(to),
  ])
  if (shown.status === 'fulfilled' && typeof shown.value === 'string') return { txid: shown.value }
  if (near.status === 'fulfilled' && mayBePaid(near.value)) {
    const txid = near.value.swapDetails.originChainTxHashes[0]?.hash
    return txid ? { txid } : {}
  }
  if (shown.status === 'rejected') throw shown.reason
  if (shown.value) return {}
  // NEAR empties the address once it has the coins, so there a balance of nothing is a no only with NEAR's own word.
  if (!listsPayments && near.status === 'rejected') throw near.reason
  return undefined
}

/** TON and Bitcoin list what an address was paid, so the payment is found with its transaction. */
function paymentTo(record: SwapRecord, to: string, least: bigint): Promise<string | undefined> {
  const { chain, address } = coinOf(record)
  return CHAINS[chain].kind === 'ton' ? tonPaymentTo(to, address, least) : bitcoinPaymentTo(to, least)
}

/** EVM networks and Solana: whether the coins are at the address right now. */
async function holds(record: SwapRecord, to: string, least: bigint): Promise<boolean> {
  const { chain: id, address: token } = coinOf(record)
  const chain = CHAINS[id]
  if (chain.kind === 'solana')
    return (await (token === null ? getLamports(to) : getSplBalance(to, token))) >= least
  if (chain.kind !== 'evm' || !('evmChainId' in chain)) throw new Error(`${chain.name} cannot be read here`)
  const held = await heldAt({
    chainId: chain.evmChainId,
    token: token as Address | null,
    address: to as Address,
  })
  return held >= least
}

/**
 * EVM: the paying account has a transaction waiting for a block (a low fee can hold one for many minutes), which may be
 * this payment. Past the quote it no longer matters: nothing more is asked for this swap. It is a second look, so a
 * network that will not say does not hold the swap up.
 */
async function onItsWay(record: SwapRecord): Promise<boolean> {
  const chain = CHAINS[coinOf(record).chain]
  const payer = record.addresses.stableSide
  if (chain.kind !== 'evm' || !('evmChainId' in chain) || !payer || tooLate(record)) return false
  return inFlight({ chainId: chain.evmChainId, address: payer as Address }).catch(() => false)
}

/**
 * For a wallet that sends by itself, once it was asked: the swap on its way when its deposit address was paid. Whether
 * that ask is still open, was turned down, ran out or was cancelled makes no difference to the address.
 */
export async function landedIfPaid(record: SwapRecord, log: Log): Promise<SwapRecord | undefined> {
  if (!isAsked(record) && (record.askedAt === undefined || record.sending)) return undefined
  const paid = await paidDeposit(record)
  if (!paid) return undefined
  log('found', `the deposit address was paid${paid.txid ? `: ${paid.txid}` : ''}`)
  return landed(record.sending ? record : pendingDeposit(record, '', { kind: 'asked', until: 0 }), paid.txid)
}

/**
 * Settles a payment whose answer was lost: on its way when it is out, back to a new approval when it provably never
 * will be. Throws while neither is known, and nothing new is asked until then.
 */
export async function settleOutside(record: SwapRecord, options: StepOptions, log: Log): Promise<SwapRecord> {
  const { sending } = record
  const outside = sending?.outside
  if (!sending || !outside) return record
  const { name } = CHAINS[coinOf(record).chain]
  const done = async (next: SwapRecord) => {
    await options.checkpoint?.(next)
    return next
  }
  const never = (why: string, patch: Partial<SwapRecord> = {}) => {
    log('never sent', why)
    return done(withoutSending(record, patch))
  }
  const unread = () => {
    throw new Error(
      `Hashi cannot reach ${name} to check your last approval yet. Try again in a moment; nothing new will be asked.`,
    )
  }
  if (outside.kind === 'asked') {
    // Read before the clock: a payment made in its last second still counts.
    const ranOut = Date.now() > outside.until
    const paid = await landedIfPaid(record, log).catch(unread)
    if (paid) return done(paid)
    if (!ranOut || (await onItsWay(record))) throw new Error(STILL_OPEN)
    // A Bitcoin wallet's window can still be open, and still pay: the address stays watched, and is read before a new ask.
    return never(`${name} shows no payment, and the wallet's request has run out`, { askedAt: Date.now() })
  }
  if (outside.kind === 'tron') {
    const fate = await tronFate(outside.txid, outside.expires).catch(unread)
    if (fate === 'done') return done(landed(record, outside.txid))
    if (fate === 'failed') return tronFailed(record, options)
    if (fate === 'never') return never(`${outside.txid} ran out before it reached a block`)
  } else {
    if (await bitcoinKnows(outside.txid).catch(unread)) return done(landed(record, outside.txid))
  }
  // Not there, and still able to go out: the same signed payment is sent again, while its quote is good.
  if (tooLate(record)) {
    // Tron says itself when a payment is dead. Bitcoin never does, but only Hashi holds this one, and it stays here.
    if (outside.kind === 'tron') throw new Error(STILL_OPEN)
    return never(`${outside.txid} is not on Bitcoin, and its quote has run out`)
  }
  const sent = await (outside.kind === 'tron' ? broadcastTron(sending.raw) : broadcastBitcoin(sending.raw))
  if (sent.state === 'spent')
    return never(`${outside.txid}: a coin it needed was spent by another transaction`)
  if (sent.state !== 'sent') throw new Error(STILL_OPEN)
  log('sent again', `${outside.txid}: the answer was lost; the same payment is out now`)
  // Tron can still turn it down in its block: `tronFate` says which, at the next look.
  if (outside.kind === 'tron') throw new Error(STILL_OPEN)
  return done(landed(record, outside.txid))
}
