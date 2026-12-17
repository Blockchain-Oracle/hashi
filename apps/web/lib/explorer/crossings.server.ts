import 'server-only'
import { cashAddressToLockingBytecode, decodeTransaction, hexToBin } from '@bitauth/libauth'
import { z } from 'zod'
import { addressHistory, rawTransaction } from '@/lib/bch/electrum'
import { BCH_ASSETS, type BchAssetId, NEAR_BCH_ASSET_ID, OUTSIDE_COINS } from '@/lib/constants/assets'
import { CHAINS, type ChainId } from '@/lib/constants/chains'
import { nearIntentsUrl, txUrl } from '@/lib/constants/explorers'
import { serverEnv } from '@/lib/env.server'
import { type PoolTrade, purchaseAfterDelivery, saleBehindDeposit } from './bch-trades'
import { tookSeconds } from './took.server'

/**
 * Every swap made through Hashi, for /explorer: NEAR Intents' own records of the swaps carrying Hashi's referral
 * (its Explorer API, read with Hashi's partner key), and, for a swap into PUSD or MUSD that paid a swap contract, the
 * contract's Cauldron trade read off the Bitcoin Cash chain. Nothing here comes from a browser, so nothing here can be
 * made up: each row is a provider's record or a chain transaction, linked.
 */

const EXPLORER_URL = 'https://explorer.near-intents.org/api/v0/transactions'
const REFERRAL = 'hashi'
/** NEAR allows one Explorer request every 5 s per partner; the page refreshes its copy once a minute. */
const CACHE_MS = 60_000
/** NEAR's largest page. */
const MAX_ROWS = 1000
/** The two requests of a refresh are this far apart (NEAR's limit is one every 5 s). */
const REQUEST_GAP_MS = 5_500
/** Swaps still waiting for their deposit: the latest ones, from the last day (older quotes ran out unpaid). */
const WAITING_ROWS = 100
const WAITING_WINDOW_MS = 24 * 60 * 60 * 1000

/** The Explorer API lists hashes as strings; 1Click's status API wraps each in `{ hash }`. Both read as strings. */
const txHashes = z
  .array(z.union([z.string(), z.object({ hash: z.string() }).transform((h) => h.hash)]))
  .default([])

const nearRow = z.object({
  originAsset: z.string(),
  destinationAsset: z.string(),
  depositAddress: z.string(),
  recipient: z.string().nullable(),
  senders: z.array(z.string()).nullable().optional(),
  refundTo: z.string().nullable().optional(),
  status: z.string(),
  createdAtTimestamp: z.number(),
  amountInFormatted: z.string(),
  amountOutFormatted: z.string(),
  amountInUsd: z.string().nullable().optional(),
  amountOutUsd: z.string().nullable().optional(),
  originChainTxHashes: txHashes,
  destinationChainTxHashes: txHashes,
})
type NearRow = z.infer<typeof nearRow>

export interface Side {
  /** Empty while not known yet (NEAR fills it in once the deposit is credited). */
  amount: string
  asset: string
  chain: ChainId
  usd?: number
}

export interface Crossing {
  id: string
  at: number
  status: 'done' | 'refunded' | 'pending' | 'failed'
  direction: 'in' | 'out'
  pay: Side
  get: Side
  /** The BCH the bridge delivered, when the swap went on into PUSD or MUSD through a swap contract. */
  via?: Side
  /** The path it took, in order: "NEAR Intents", "Cauldron → NEAR Intents", "NEAR Intents → swap contract → Cauldron"… */
  route: string
  links: { label: string; href: string }[]
  /** Server only, for search: every hash, address, amount and name on the swap, lower case. Never sent to a page. */
  match: string
  /** Server only: the addresses that paid, were paid, or would be refunded, lower case: whose swap it is. */
  who: string[]
  /** Server only: the transaction that delivered the money, and its chain. */
  delivery?: { chain: ChainId; txid: string }
}

export interface Ledger {
  crossings: Crossing[]
  /** False when the partner key is not set or NEAR's Explorer did not answer: the page says so. */
  live: boolean
  updatedAt: number
}

/**
 * One side of a swap. NEAR reports 0 for a side it has not settled yet (a deposit still confirming, a delivery not
 * made): that is "not known yet" (an empty amount, no dollar value), never a real zero.
 */
function side(assetId: string, reported: string, usd?: string | null): Side | undefined {
  const amount = Number(reported) > 0 ? reported : ''
  const value = amount && usd ? Number(usd) : undefined
  const base = value !== undefined && Number.isFinite(value) && value > 0 ? { usd: value } : {}
  if (assetId === NEAR_BCH_ASSET_ID) return { amount, asset: 'BCH', chain: 'bch', ...base }
  const coin = OUTSIDE_COINS.find((s) => s.nearAssetId === assetId)
  return coin ? { amount, asset: coin.symbol, chain: coin.chain, ...base } : undefined
}

function status(near: string): Crossing['status'] {
  if (near === 'SUCCESS') return 'done'
  if (near === 'REFUNDED') return 'refunded'
  if (near === 'FAILED') return 'failed'
  return 'pending'
}

const p2pkh = (bytecode: Uint8Array) =>
  bytecode.length === 25 && bytecode[0] === 0x76 && bytecode[1] === 0xa9 && bytecode[24] === 0xac

/** A swap contract's Cauldron trade, once found, never changes: kept for the life of the server. */
const tradeCache = new Map<string, { asset: BchAssetId; amount: string; txid: string } | null>()

/**
 * The swap contract's own trade: the transaction that spent the bridge's BCH, and the PUSD or MUSD it paid to the
 * person's wallet (a P2PKH output carrying the token). Null while the BCH has not moved, or when it went back as BCH.
 */
async function contractTrade(contract: string, deliveryTxid: string | undefined) {
  if (tradeCache.has(contract)) return tradeCache.get(contract) ?? null
  const history = await addressHistory(contract)
  const trade = history.find((h) => h.txid !== deliveryTxid)
  if (!trade) return null
  const decoded = decodeTransaction(hexToBin(await rawTransaction(trade.txid)))
  if (typeof decoded === 'string') return null
  const self = cashAddressToLockingBytecode(contract)
  for (const asset of ['PUSD', 'MUSD'] as const) {
    const category = BCH_ASSETS[asset].category
    const paid = decoded.outputs
      .filter(
        (o) =>
          o.token !== undefined &&
          Buffer.from(o.token.category).toString('hex') === category &&
          p2pkh(o.lockingBytecode) &&
          (typeof self === 'string' ||
            Buffer.compare(Buffer.from(self.bytecode), Buffer.from(o.lockingBytecode)) !== 0),
      )
      .reduce((sum, o) => sum + (o.token?.amount ?? 0n), 0n)
    if (paid > 0n) {
      const found = {
        asset,
        amount: (Number(paid) / 10 ** BCH_ASSETS[asset].decimals).toFixed(2),
        txid: trade.txid,
      }
      tradeCache.set(contract, found)
      return found
    }
  }
  tradeCache.set(contract, null)
  return null
}

/**
 * The Cauldron trade on a swap's Bitcoin Cash side, once found, never changes: kept for the life of the server. Not
 * found yet (a sale still unconfirmed, a delivery not spent yet) is asked again after a while.
 */
const tradeFound = new Map<string, PoolTrade>()
const tradeMissing = new Map<string, number>()
const TRADE_RECHECK_MS = 10 * 60_000

async function cachedTrade(key: string, find: () => Promise<PoolTrade | null>): Promise<PoolTrade | null> {
  const found = tradeFound.get(key)
  if (found) return found
  const missed = tradeMissing.get(key)
  if (missed !== undefined && Date.now() - missed < TRADE_RECHECK_MS) return null
  const trade = await find().catch(() => null)
  if (trade) tradeFound.set(key, trade)
  else tradeMissing.set(key, Date.now())
  return trade
}

/** A deposit transaction never changes once seen: the BCH it paid each deposit address, kept for the server's life. */
const depositCache = new Map<string, string>()

/** The BCH a Bitcoin Cash transaction paid to `address`, as a decimal string; empty when it can't be read. */
async function bchPaidTo(txid: string, address: string): Promise<string> {
  const key = `${txid}:${address}`
  const cached = depositCache.get(key)
  if (cached !== undefined) return cached
  const decoded = decodeTransaction(hexToBin(await rawTransaction(txid)))
  const target = cashAddressToLockingBytecode(address)
  if (typeof decoded === 'string' || typeof target === 'string') return ''
  const sats = decoded.outputs
    .filter((o) => Buffer.compare(Buffer.from(o.lockingBytecode), Buffer.from(target.bytecode)) === 0)
    .reduce((sum, o) => sum + o.valueSatoshis, 0n)
  const paid = sats > 0n ? (Number(sats) / 1e8).toFixed(8).replace(/\.?0+$/, '') : ''
  depositCache.set(key, paid)
  return paid
}

async function toCrossing(row: NearRow): Promise<Crossing | undefined> {
  const pay = side(row.originAsset, row.amountInFormatted, row.amountInUsd)
  const get = side(row.destinationAsset, row.amountOutFormatted, row.amountOutUsd)
  if (!pay || !get) return undefined
  const direction = pay.chain === 'bch' ? 'out' : 'in'
  const origin = row.originChainTxHashes[0]
  // A Bitcoin Cash deposit NEAR has not credited yet (still confirming): the amount it paid is on the chain already.
  if (!pay.amount && pay.chain === 'bch' && origin)
    pay.amount = await bchPaidTo(origin, row.depositAddress).catch(() => '')
  const delivery = row.destinationChainTxHashes[0]
  const links: Crossing['links'] = []
  if (origin)
    links.push({
      label: CHAINS[pay.chain].name,
      href: txUrl(pay.chain, origin),
    })
  links.push({ label: 'NEAR Intents', href: nearIntentsUrl(row.depositAddress) })
  if (delivery)
    links.push({
      label: CHAINS[get.chain].name,
      href: txUrl(get.chain, delivery),
    })

  const crossing: Crossing = {
    id: row.depositAddress,
    at: row.createdAtTimestamp * 1000,
    status: status(row.status),
    direction,
    pay,
    get,
    route: direction === 'in' ? 'NEAR Intents' : 'Bitcoin Cash → NEAR Intents',
    links,
    match: '',
    who: [row.recipient, row.refundTo, ...(row.senders ?? [])].flatMap((a) => (a ? [a.toLowerCase()] : [])),
    ...(delivery ? { delivery: { chain: get.chain, txid: delivery } } : {}),
  }
  // Into a swap contract (a P2SH address): the person's PUSD or MUSD comes from the contract's own trade.
  if (direction === 'in' && row.recipient?.startsWith('bitcoincash:p') && crossing.status === 'done') {
    const trade = await contractTrade(row.recipient, delivery).catch(() => null)
    if (trade) {
      crossing.via = get
      crossing.get = { amount: trade.amount, asset: trade.asset, chain: 'bch' }
      crossing.route = 'NEAR Intents → swap contract → Cauldron'
      crossing.links.push({ label: 'Cauldron trade', href: txUrl('bch', trade.txid) })
    }
  }
  // Into the person's own address, then finished in their wallet: the Cauldron purchase that spent the delivered BCH.
  if (
    direction === 'in' &&
    row.recipient?.startsWith('bitcoincash:q') &&
    crossing.status === 'done' &&
    delivery
  ) {
    const recipient = row.recipient
    const trade = await cachedTrade(`buy:${delivery}`, () => purchaseAfterDelivery(recipient, delivery))
    if (trade) {
      crossing.via = get
      crossing.get = { amount: trade.amount, asset: trade.asset, chain: 'bch' }
      crossing.route = 'NEAR Intents → Cauldron'
      crossing.links.push({ label: 'Cauldron trade', href: txUrl('bch', trade.txid) })
    }
  }
  // Out of Bitcoin Cash, starting from PUSD or MUSD: NEAR sees only the BCH its deposit received, the chain shows the
  // token that was sold for it (in the deposit itself, or in a sale just before).
  if (direction === 'out' && origin) {
    const trade = await cachedTrade(`sell:${origin}`, () => saleBehindDeposit(origin, row.depositAddress))
    if (trade) {
      crossing.via = pay
      crossing.pay = {
        amount: trade.amount,
        asset: trade.asset,
        chain: 'bch',
        ...(pay.usd ? { usd: pay.usd } : {}),
      }
      crossing.route = 'Cauldron → NEAR Intents'
      const sale = { label: 'Cauldron sale', href: txUrl('bch', trade.txid) }
      if (trade.txid === origin) crossing.links[0] = sale
      else crossing.links.unshift(sale)
    }
  }
  crossing.match = [
    row.depositAddress,
    row.recipient ?? '',
    ...(row.senders ?? []),
    ...row.originChainTxHashes,
    ...row.destinationChainTxHashes,
    ...crossing.links.map((l) => l.href.split('/').pop() ?? ''),
    crossing.pay.amount,
    crossing.pay.asset,
    crossing.get.amount,
    crossing.get.asset,
    CHAINS[crossing.pay.chain].name,
    CHAINS[crossing.get.chain].name,
  ]
    .join(' ')
    .toLowerCase()
  return crossing
}

let cached: Ledger | undefined
let pending: Promise<Ledger> | undefined
let attemptedAt = 0

async function fetchRows(key: string, status?: string): Promise<NearRow[]> {
  const params = new URLSearchParams({
    referral: REFERRAL,
    numberOfTransactions: String(status ? WAITING_ROWS : MAX_ROWS),
  })
  if (status) params.set('statuses', status)
  const response = await fetch(`${EXPLORER_URL}?${params}`, {
    headers: { Authorization: `Bearer ${key}` },
    cache: 'no-store',
  })
  if (!response.ok) throw new Error(`NEAR Intents Explorer answered ${response.status}`)
  return z.array(nearRow).parse(await response.json())
}

/**
 * Swaps out of Bitcoin Cash whose deposit is on the chain but not yet registered by NEAR. NEAR marks a Bitcoin Cash
 * deposit only once it confirms, and its Explorer leaves out a swap waiting for its deposit unless asked for that
 * status by name; so for the first block after paying, the swap would be missing. One is kept when its deposit
 * address holds a transaction (the mempool counts), which also gives its deposit; a quote nobody paid stays out.
 */
async function paidWhileWaiting(key: string): Promise<NearRow[]> {
  const since = Date.now() - WAITING_WINDOW_MS
  const waiting = (await fetchRows(key, 'PENDING_DEPOSIT')).filter(
    (row) => row.originAsset === NEAR_BCH_ASSET_ID && row.createdAtTimestamp * 1000 >= since,
  )
  const paid = await Promise.all(
    waiting.map(async (row) => {
      const history = await addressHistory(row.depositAddress).catch(() => [])
      return history.length ? { ...row, originChainTxHashes: history.map((h) => h.txid) } : undefined
    }),
  )
  return paid.filter((row): row is NearRow => row !== undefined)
}

async function load(): Promise<Ledger> {
  const key = serverEnv.NEAR_INTENTS_EXPLORER_JWT
  if (!key) return { crossings: [], live: false, updatedAt: Date.now() }
  const rows = await fetchRows(key)
  await new Promise((resolve) => setTimeout(resolve, REQUEST_GAP_MS))
  const listed = new Set(rows.map((row) => row.depositAddress))
  const waiting = (await paidWhileWaiting(key).catch(() => [])).filter(
    (row) => !listed.has(row.depositAddress),
  )
  const crossings = (await Promise.all([...rows, ...waiting].map(toCrossing))).filter(
    (c): c is Crossing => c !== undefined,
  )
  crossings.sort((a, b) => b.at - a.at)
  return { crossings, live: true, updatedAt: Date.now() }
}

/**
 * The ledger, about a minute old at most. A visitor never waits on a refresh (two NEAR requests 5 s apart): the last
 * copy answers at once while the next one loads, and only the very first load is waited for. A failed refresh keeps
 * the last good copy and is tried again a minute later; with no copy yet, the next visitor tries again at once.
 */
export async function getLedger(): Promise<Ledger> {
  if (!pending && Date.now() - attemptedAt >= (cached ? CACHE_MS : REQUEST_GAP_MS)) {
    attemptedAt = Date.now()
    pending = load()
      .then((ledger) => {
        cached = ledger
        return ledger
      })
      .catch(() => cached ?? { crossings: [], live: false, updatedAt: Date.now() })
      .finally(() => {
        pending = undefined
      })
  }
  return cached ?? pending ?? { crossings: [], live: false, updatedAt: Date.now() }
}

export const PAGE_SIZE = 5

export interface LedgerQuery {
  q?: string | undefined
  dir?: 'in' | 'out' | undefined
  /** The other chain (not Bitcoin Cash). */
  chain?: string | undefined
  /** A coin on either side: USDC, USDT, PUSD, MUSD, BCH. */
  coin?: string | undefined
  status?: Crossing['status'] | undefined
  page?: number | undefined
}

export const STATUSES: Crossing['status'][] = ['pending', 'done', 'refunded', 'failed']

/** A swap as a page gets it, with how long it took when the chain it was delivered on says so. */
export type PublicCrossing = Omit<Crossing, 'match' | 'who' | 'delivery'> & {
  tookSeconds?: number
  /** Never on a page: a whole `Crossing` does not pass for a public one. */
  match?: never
  who?: never
}

function publicOf({ match: _match, who: _who, delivery: _delivery, ...rest }: Crossing): PublicCrossing {
  return rest
}

/** Rows ready for a page, each with the time it took. A chain slow to answer is left for the next refresh. */
export async function withTimes(crossings: Crossing[]): Promise<PublicCrossing[]> {
  return Promise.all(
    crossings.map(async (c) => {
      const seconds =
        c.status === 'done' && c.delivery ? await tookSeconds(c.id, c.at, c.delivery) : undefined
      return { ...publicOf(c), ...(seconds === undefined ? {} : { tookSeconds: seconds }) }
    }),
  )
}

const MAX_HISTORY = 50

/** The latest swaps any of these addresses paid for, received or would be refunded: one person's own history. */
export function swapsOf(crossings: Crossing[], addresses: string[]): PublicCrossing[] {
  const mine = new Set(addresses.map((a) => a.toLowerCase()))
  return crossings
    .filter((c) => c.who.some((a) => mine.has(a)))
    .slice(0, MAX_HISTORY)
    .map(publicOf)
}

/** One page of the ledger after search and filters, and what the filters can offer. */
export function queryLedger(crossings: Crossing[], query: LedgerQuery) {
  const terms = (query.q ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  const other = (c: Crossing) => (c.direction === 'in' ? c.pay.chain : c.get.chain)
  const filtered = crossings.filter(
    (c) =>
      (!query.dir || c.direction === query.dir) &&
      (!query.chain || other(c) === query.chain) &&
      (!query.coin || c.pay.asset === query.coin || c.get.asset === query.coin) &&
      (!query.status || c.status === query.status) &&
      terms.every((t) => c.match.includes(t)),
  )
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const page = Math.min(Math.max(1, Math.floor(query.page ?? 1)), pages)
  const rows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
  const tally = (values: string[]) => {
    const counts = new Map<string, number>()
    for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1)
    return [...counts].map(([id, n]) => ({ id, n })).sort((x, y) => y.n - x.n)
  }
  const chains = tally(crossings.map(other)) as { id: ChainId; n: number }[]
  const coins = tally(crossings.flatMap((c) => [...new Set([c.pay.asset, c.get.asset])]))
  // Every status, even at zero: the filter shows what a swap can be, not only what has happened so far.
  const statuses = STATUSES.map((id) => ({ id, n: crossings.filter((c) => c.status === id).length }))
  return { rows, total: filtered.length, page, pages, pageSize: PAGE_SIZE, chains, coins, statuses }
}
