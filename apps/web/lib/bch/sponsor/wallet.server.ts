import 'server-only'
import { randomBytes } from 'node:crypto'
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  binToHex,
  CashAddressType,
  createVirtualMachineBch2026,
  decodeTransaction,
  encodeCashAddress,
  encodeLockingBytecodeP2pkh,
  encodeTransaction,
  hash160,
  hash256,
  hexToBin,
  lockingBytecodeToCashAddress,
  type Output,
  secp256k1,
  type TransactionCommon,
} from '@bitauth/libauth'
import { NEAR_BCH_ASSET_ID } from '@/lib/constants/assets'
import { BCH_ADDRESS_PREFIX } from '@/lib/constants/chains'
import { serverEnv } from '@/lib/env.server'
import { getNearStatus } from '@/lib/providers/near'
import { getThorInbound } from '@/lib/providers/thorchain'
import { broadcast, listUnspent, type Utxo } from '../electrum'
import { checkSponsored, DUST_SATS, SPONSOR_ENDS_AT, SPONSOR_SIGHASH } from './policy'
import { signP2pkhInput } from './sign'

/**
 * Hashi's Bitcoin Cash fee wallet (gas on us). One key, server-side only (SPONSOR_BCH_KEY). Its BCH sits in many
 * coins of `SPLIT_SATS`, split from whatever it is funded with, so swaps running at the same time never wait on one
 * coin. A swap holds a coin for a few minutes (a ticket), builds its transaction with it, and asks for Hashi's
 * signature, which is given only under `policy.ts` and within the day's budget. Every signature is logged to the
 * persistent volume, so the budget survives a restart.
 */

/** The size of the coins the wallet splits itself into: enough for the largest Cauldron trade's fee. */
const SPLIT_SATS = 30_000n
/** Coins made per split transaction. */
const SPLIT_OUTPUTS = 40
/** Fewer ready coins than this, and the wallet splits more (when it holds a big enough coin). */
const MIN_READY = 8
/** Leftover coins under this are swept into the next split. */
const SMALL_SATS = 5_000n
/** A held coin goes back to the pool after this, unless signed. */
const TICKET_MS = 15 * 60_000
/** A coin whose transaction Hashi signed stays out of the pool this long (the swap may still send it). */
const SIGNED_HOLD_MS = 60 * 60_000
/** What Hashi spends on fees in one UTC day, at most (≈ $2 at $200 per BCH): a cap on any abuse. */
export const DAILY_BUDGET_SATS = 1_000_000n
/** Under this the wallet reads as not funded: the swap screen stops promising "Paid by Hashi". */
const FUNDED_SATS = 60_000n
/** Under this the wallet reads as low and the uptime watch asks for a top-up (about half of a first top-up). */
const LOW_SATS = 100_000n
const UNSPENT_TTL_MS = 10_000

interface Keys {
  privateKey: Uint8Array
  publicKey: Uint8Array
  lockingBytecode: Uint8Array
  address: string
}

let keysCache: Keys | null | undefined
function keys(): Keys | undefined {
  if (keysCache !== undefined) return keysCache ?? undefined
  const hex = serverEnv.SPONSOR_BCH_KEY
  if (!hex) {
    keysCache = null
    return undefined
  }
  const privateKey = hexToBin(hex.slice(2))
  const publicKey = secp256k1.derivePublicKeyCompressed(privateKey)
  if (typeof publicKey === 'string') throw new Error(`SPONSOR_BCH_KEY: ${publicKey}`)
  const payload = hash160(publicKey)
  keysCache = {
    privateKey,
    publicKey,
    lockingBytecode: encodeLockingBytecodeP2pkh(payload),
    address: encodeCashAddress({ payload, prefix: BCH_ADDRESS_PREFIX, type: CashAddressType.p2pkh }).address,
  }
  return keysCache
}

interface Ticket {
  coin: Utxo
  expires: number
  /** The most any of its signed versions costs (only one can ever be mined: they all spend this coin). */
  charged: bigint
}

const tickets = new Map<string, Ticket>()
/** Coins out of the pool until a time: held by a ticket, signed into a transaction, or being split. */
const held = new Map<string, number>()
/** Hashi's own split transactions: their coins are safe to hand out before a block (only Hashi spends them). */
const ownSplits = new Set<string>()
let spentToday = { day: '', sats: 0n }
let loaded: Promise<void> | undefined

const keyOf = (c: { txid: string; vout: number }) => `${c.txid}:${c.vout}`
const today = () => new Date().toISOString().slice(0, 10)
const logPath = () => join(serverEnv.SPONSOR_STORE_DIR, 'log.jsonl')

/** Today's spending and recent splits, read back from the log once per process. */
function load() {
  loaded ??= (async () => {
    const day = today()
    spentToday = { day, sats: 0n }
    const text = await readFile(logPath(), 'utf8').catch(() => '')
    const charged = new Map<string, bigint>()
    for (const line of text.split('\n')) {
      if (!line) continue
      try {
        const entry = JSON.parse(line) as { day?: string; ticket?: string; cost?: string; split?: string }
        if (entry.split) ownSplits.add(entry.split)
        if (entry.day === day && entry.ticket && entry.cost) {
          const cost = BigInt(entry.cost)
          if (cost > (charged.get(entry.ticket) ?? 0n)) charged.set(entry.ticket, cost)
        }
      } catch {
        // A torn last line after a crash: skipped.
      }
    }
    for (const cost of charged.values()) spentToday.sats += cost
  })()
  return loaded
}

async function log(entry: Record<string, string | number>) {
  await mkdir(serverEnv.SPONSOR_STORE_DIR, { recursive: true })
  await appendFile(logPath(), `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`)
}

function budgetLeft() {
  if (spentToday.day !== today()) spentToday = { day: today(), sats: 0n }
  return DAILY_BUDGET_SATS - spentToday.sats
}

let unspent: { at: number; coins: Promise<Utxo[]> } | undefined
function coins(fresh = false): Promise<Utxo[]> {
  const k = keys()
  if (!k) return Promise.resolve([])
  if (fresh || !unspent || Date.now() - unspent.at > UNSPENT_TTL_MS) {
    const read = listUnspent(k.address).then((list) => list.filter((c) => !c.token))
    unspent = { at: Date.now(), coins: read }
    read.catch(() => {
      unspent = undefined
    })
  }
  return unspent.coins
}

const isHeld = (c: Utxo, now: number) => (held.get(keyOf(c)) ?? 0) > now
const isReady = (c: Utxo, now: number) => !isHeld(c, now) && (c.height > 0 || ownSplits.has(c.txid))

export interface SponsorStatus {
  /** The key is set and December is not over. */
  enabled: boolean
  /** Enabled, holding enough, and within today's budget: swaps can count on Hashi paying. */
  funded: boolean
  /** Under the low-balance line (the uptime watch alerts). */
  low: boolean
  address: string | null
  balanceSats: string
  readyCoins: number
  endsAt: string
}

export async function sponsorStatus(): Promise<SponsorStatus> {
  const k = keys()
  const enabled = Boolean(k) && Date.now() < SPONSOR_ENDS_AT
  const list = enabled ? await coins().catch(() => [] as Utxo[]) : []
  await load()
  const now = Date.now()
  const balance = list.reduce((sum, c) => sum + c.value, 0n)
  const ready = list.filter((c) => isReady(c, now) && c.value >= SMALL_SATS)
  const working = ready.filter((c) => c.value < 3n * SPLIT_SATS).length
  const splittable = ready.some((c) => c.value >= 3n * SPLIT_SATS)
  // A top-up becomes fee coins as soon as it is confirmed: the swap screen and the uptime watch ask every minute.
  if (enabled && working < MIN_READY && splittable) void split()
  return {
    enabled,
    // Only with a coin ready to hand out: a top-up still waiting for its block promises nothing yet.
    funded: enabled && balance >= FUNDED_SATS && budgetLeft() > 0n && ready.length > 0,
    low: enabled && balance < LOW_SATS,
    address: k?.address ?? null,
    balanceSats: balance.toString(),
    readyCoins: ready.length,
    endsAt: new Date(SPONSOR_ENDS_AT).toISOString(),
  }
}

/** Signs and sends a split: the biggest ready coin (and small leftovers) into `SPLIT_SATS` coins. */
let splitting: Promise<void> | undefined
function split(): Promise<void> {
  splitting ??= (async () => {
    const k = keys()
    if (!k) return
    const now = Date.now()
    const ready = (await coins(true))
      .filter((c) => isReady(c, now))
      .sort((a, b) => (a.value > b.value ? -1 : 1))
    const big = ready[0]
    if (!big || big.value < 3n * SPLIT_SATS) return
    const small = ready.filter((c) => c.value < SMALL_SATS).slice(0, 20)
    const inputs = [big, ...small]
    const total = inputs.reduce((sum, c) => sum + c.value, 0n)
    const count = Math.min(SPLIT_OUTPUTS, Number((total - 2n * SPLIT_SATS) / SPLIT_SATS))
    if (count < 1) return
    const lockingBytecode = k.lockingBytecode
    const draft: TransactionCommon = {
      version: 2,
      locktime: 0,
      inputs: inputs.map((c) => ({
        outpointTransactionHash: hexToBin(c.txid),
        outpointIndex: c.vout,
        sequenceNumber: 0xffffffff,
        unlockingBytecode: new Uint8Array(),
      })),
      outputs: [
        ...Array.from({ length: count }, () => ({ lockingBytecode, valueSatoshis: SPLIT_SATS })),
        { lockingBytecode, valueSatoshis: 0n },
      ],
    }
    const size = BigInt(encodeTransaction(draft).length) + 100n * BigInt(inputs.length)
    const rest = total - SPLIT_SATS * BigInt(count) - size
    if (rest < DUST_SATS) return
    const sourceOutputs: Output[] = inputs.map((c) => ({ valueSatoshis: c.value, lockingBytecode }))
    let tx: TransactionCommon = {
      ...draft,
      outputs: draft.outputs.map((o, i) => (i === count ? { ...o, valueSatoshis: rest } : o)),
    }
    for (const c of inputs) held.set(keyOf(c), Number.POSITIVE_INFINITY)
    try {
      for (let i = 0; i < inputs.length; i++) tx = signP2pkhInput(tx, sourceOutputs, i, k.privateKey, 0x41)
      const raw = binToHex(encodeTransaction(tx))
      const txid = await broadcast(raw)
      ownSplits.add(txid)
      // Sent: a failed log line must not undo that (the coins are spent either way).
      await log({ split: txid, coins: count, each: SPLIT_SATS.toString() }).catch((error) =>
        console.error('sponsor log failed', error),
      )
      await coins(true).catch(() => [])
    } catch (error) {
      for (const c of inputs) held.delete(keyOf(c))
      console.error('sponsor split failed', error)
    }
  })().finally(() => {
    splitting = undefined
  })
  return splitting
}

export class SponsorRefusal extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
    this.name = 'SponsorRefusal'
  }
}

/** Holds one ready coin worth at least `minSats` for a swap. The smallest that fits; big ones are kept for splits. */
export async function reserveCoin(minSats: bigint) {
  const k = keys()
  if (!k || Date.now() >= SPONSOR_ENDS_AT) throw new SponsorRefusal('Hashi is not paying fees right now', 503)
  await load()
  if (budgetLeft() <= 0n) throw new SponsorRefusal("Today's fee budget is spent", 503)
  const pick = async () => {
    const now = Date.now()
    const ready = (await coins()).filter((c) => isReady(c, now) && c.value >= minSats)
    return ready.sort((a, b) => (a.value < b.value ? -1 : 1))
  }
  let ready = await pick()
  const working = ready.filter((c) => c.value < 3n * SPLIT_SATS)
  if (working.length === 0) {
    await split()
    ready = await pick()
  } else if (working.length < MIN_READY) {
    void split()
  }
  const coin = ready.find((c) => c.value < 3n * SPLIT_SATS) ?? ready[0]
  if (!coin) throw new SponsorRefusal("Hashi's fee wallet has no coin ready", 503)
  const ticket = binToHex(randomBytes(16))
  const expires = Date.now() + TICKET_MS
  tickets.set(ticket, { coin, expires, charged: 0n })
  held.set(keyOf(coin), expires)
  for (const [id, t] of tickets) if (t.expires < Date.now()) tickets.delete(id)
  return {
    ticket,
    txid: coin.txid,
    vout: coin.vout,
    value: coin.value.toString(),
    lockingHex: binToHex(k.lockingBytecode),
  }
}

/** A plain payment must pay a live bridge deposit: a NEAR address waiting for BCH, or THORChain's BCH vault. */
async function checkDeposit(tx: TransactionCommon): Promise<string | undefined> {
  const first = tx.outputs[0]
  if (!first) return 'No output'
  const decoded = lockingBytecodeToCashAddress({
    bytecode: first.lockingBytecode,
    prefix: BCH_ADDRESS_PREFIX,
  })
  if (typeof decoded === 'string') return 'The first output is not an address'
  const memo = tx.outputs.some((o) => o.lockingBytecode[0] === 0x6a)
  if (memo) {
    const inbound = await getThorInbound().catch(() => [])
    const vault = inbound.find((i) => i.chain === 'BCH')
    const plain = (a: string) => a.replace(/^bitcoincash:/, '')
    return vault && plain(vault.address) === plain(decoded.address)
      ? undefined
      : "The first output is not THORChain's Bitcoin Cash vault"
  }
  const status = await getNearStatus(decoded.address).catch(() => undefined)
  if (status?.status !== 'PENDING_DEPOSIT') return 'The first output is not a deposit address waiting for BCH'
  if (status.quoteResponse?.quoteRequest?.originAsset !== NEAR_BCH_ASSET_ID)
    return 'This deposit address is not for Bitcoin Cash'
  return undefined
}

let vm: ReturnType<typeof createVirtualMachineBch2026> | undefined

/**
 * Hashi's signature on its coin in a swap's transaction, under the policy and the day's budget. Returns the
 * transaction with Hashi's input unlocked; the wallet signs the rest and the swap sends it.
 */
export async function signSponsored(ticketId: string, txHex: string, sourceOutputs: Output[]) {
  const k = keys()
  if (!k || Date.now() >= SPONSOR_ENDS_AT) throw new SponsorRefusal('Hashi is not paying fees right now', 503)
  await load()
  const ticket = tickets.get(ticketId)
  if (!ticket || ticket.expires < Date.now())
    throw new SponsorRefusal('This hold on a fee coin has run out', 410)
  const check = checkSponsored(txHex, sourceOutputs, {
    txid: ticket.coin.txid,
    vout: ticket.coin.vout,
    value: ticket.coin.value,
    lockingBytecode: k.lockingBytecode,
  })
  if (typeof check === 'string') throw new SponsorRefusal(check)
  const tx = decodeTransaction(hexToBin(txHex))
  if (typeof tx === 'string') throw new SponsorRefusal(tx)
  if (check.kind === 'payment') {
    const refusal = await checkDeposit(tx)
    if (refusal) throw new SponsorRefusal(refusal)
  }

  vm ??= createVirtualMachineBch2026()
  for (const i of check.preUnlocked) {
    if (i === check.sponsorIndex) continue
    const result = vm.stateSuccess(vm.evaluate({ inputIndex: i, sourceOutputs, transaction: tx }))
    if (result !== true) throw new SponsorRefusal(`Input ${i} would not verify: ${result}`)
  }

  const extra = check.cost > ticket.charged ? check.cost - ticket.charged : 0n
  if (extra > budgetLeft()) throw new SponsorRefusal("Today's fee budget is spent", 503)

  const signed = signP2pkhInput(tx, sourceOutputs, check.sponsorIndex, k.privateKey, SPONSOR_SIGHASH)
  const own = vm.stateSuccess(
    vm.evaluate({ inputIndex: check.sponsorIndex, sourceOutputs, transaction: signed }),
  )
  if (own !== true) throw new SponsorRefusal(`Hashi's own signature does not verify: ${own}`, 500)
  const raw = binToHex(encodeTransaction(signed))
  const txid = binToHex(hash256(hexToBin(raw)).reverse())

  spentToday.sats += extra
  ticket.charged += extra
  ticket.expires = Date.now() + SIGNED_HOLD_MS
  held.set(keyOf(ticket.coin), ticket.expires)
  await log({
    day: today(),
    ticket: ticketId,
    txid,
    kind: check.kind,
    cost: ticket.charged.toString(),
    fee: check.fee.toString(),
  }).catch((error) => console.error('sponsor log failed', error))
  return { tx: raw, txid, cost: check.cost.toString() }
}
