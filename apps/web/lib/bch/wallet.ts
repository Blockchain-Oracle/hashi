import { binToHex, CashAddressType, encodeCashAddress, hash160 } from '@bitauth/libauth'
import type { DappConnectionManager } from '@wizardconnect/dapp'
import { BCH_ADDRESS_PREFIX } from '@/lib/constants/chains'
import { historyLength, listUnspent, type Utxo } from './electrum'

/**
 * The connected Bitcoin Cash wallet's addresses and coins. WizardConnect hands the dapp one xpub per path; each
 * address is derived from it (child 0 = receive, 1 = change), as the organiser's reference integration does.
 */

export type WalletPath = 'receive' | 'change'

const CHILD_INDEX: Record<WalletPath, number> = { receive: 0, change: 1 }

/**
 * How many unused addresses in a row end the first look at a wallet: Paytaca's own recovery scan uses the same. Paytaca
 * moves receive and change forward together, on every spend and every new address asked for, so its coins can sit far
 * past a run of addresses nobody ever paid. Stopping at 20 read such a wallet as empty.
 */
const FIRST_GAP_LIMIT = 200
/** The same for every later look, which starts from the last used address the first one found. */
const GAP_LIMIT = 20
/** A path is never read past this index: Paytaca's own cap. */
const MAX_SCAN_PER_PATH = 2000

/** Addresses seen used once stay used: later scans read their coins without asking about their history again. */
const knownUsed = new Set<string>()
/** Each wallet's last used index, on either path, at the previous scan (keyed by its first addresses). */
const lastUsedOf = new Map<string, number>()

export interface WalletAddress {
  path: WalletPath
  index: number
  /** `bitcoincash:q…`: receives BCH (NEAR Intents and THORChain pay here). */
  plain: string
  /** `bitcoincash:z…`: the same key, marked able to receive CashTokens (PUSD and MUSD go here). */
  token: string
  /** P2PKH locking script, hex: what the Cauldron Router needs as `script_hex`. */
  lockingHex: string
}

export interface WalletUtxo extends Utxo {
  address: WalletAddress
}

export function deriveAddress(
  manager: DappConnectionManager,
  path: WalletPath,
  index: number,
): WalletAddress | undefined {
  const pubkey = manager.getPubkey(CHILD_INDEX[path], BigInt(index))
  if (!pubkey) return undefined
  const payload = hash160(pubkey)
  const plain = encodeCashAddress({
    payload,
    prefix: BCH_ADDRESS_PREFIX,
    type: CashAddressType.p2pkh,
  }).address
  const token = encodeCashAddress({
    payload,
    prefix: BCH_ADDRESS_PREFIX,
    type: CashAddressType.p2pkhWithTokens,
  }).address
  // OP_DUP OP_HASH160 <20 bytes> OP_EQUALVERIFY OP_CHECKSIG
  const lockingHex = `76a914${binToHex(payload)}88ac`
  return { path, index, plain, token, lockingHex }
}

export interface WalletScan {
  /** Every address with history, plus the first fresh one on each path. */
  addresses: WalletAddress[]
  utxos: WalletUtxo[]
}

async function everUsed(address: WalletAddress): Promise<boolean> {
  if (knownUsed.has(address.plain)) return true
  const used = (await historyLength(address.plain)) > 0
  if (used) knownUsed.add(address.plain)
  return used
}

/**
 * The whole wallet: every address with history, the next fresh one on each path, every coin. Both paths are read to
 * the same depth, past the last address used on either, in as few round trips as that allows: the first window already
 * reaches past the last address used at the previous scan, every history check in a window goes out at once, and coins
 * are read in the same burst wherever they are likely (the first addresses and those known used). The first look goes
 * deep (under a second more); later ones stay short, since one runs before every signature and holds its prompt.
 */
export async function scanWallet(manager: DappConnectionManager): Promise<WalletScan> {
  const firsts = (['receive', 'change'] as const).flatMap((path) => deriveAddress(manager, path, 0) ?? [])
  const wallet = firsts.map((address) => address.plain).join()
  const before = lastUsedOf.get(wallet)
  const gap = before === undefined ? FIRST_GAP_LIMIT : GAP_LIMIT

  const reads = new Map<string, Promise<WalletUtxo[]>>()
  const read = (address: WalletAddress) => {
    if (!reads.has(address.plain))
      reads.set(
        address.plain,
        listUnspent(address.plain).then((coins) => coins.map((coin) => ({ ...coin, address }))),
      )
  }
  const used: WalletAddress[] = []
  let lastUsed = -1
  let from = 0
  let to = Math.min((before ?? -1) + 1 + gap + GAP_LIMIT, MAX_SCAN_PER_PATH)
  while (from < to) {
    const window = firsts.flatMap(({ path }) =>
      Array.from({ length: to - from }, (_, i) => deriveAddress(manager, path, from + i) ?? []).flat(),
    )
    if (window.length === 0) break
    for (const address of window) if (address.index < GAP_LIMIT || knownUsed.has(address.plain)) read(address)
    const seen = await Promise.all(window.map(everUsed))
    window.forEach((address, i) => {
      if (!seen[i]) return
      lastUsed = Math.max(lastUsed, address.index)
      used.push(address)
      read(address)
    })
    from = to
    to = Math.min(lastUsed + 1 + gap, MAX_SCAN_PER_PATH)
  }

  // A coin read for an address that turned out unused has nothing in it; only real coins are left.
  const utxos = (await Promise.all(reads.values())).flat()
  lastUsedOf.set(wallet, lastUsed)
  const addresses = firsts.flatMap(({ path }) => {
    const known = used.filter((address) => address.path === path)
    return [...known, deriveAddress(manager, path, (known.at(-1)?.index ?? -1) + 1) ?? []].flat()
  })
  return { addresses, utxos }
}

export function outpointKey(txid: string, vout: number) {
  return `${txid}:${vout}`
}
