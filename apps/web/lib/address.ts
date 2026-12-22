import { base58ToBin, decodeBase58AddressFormat } from '@bitauth/libauth'

/**
 * Reads an address on Tron, TON or Bitcoin, checksum included, so a typo is caught before a quote asks for a deposit
 * address. Each returns the address in the form to pay, or undefined when it is not one.
 */

const TRON_VERSION = 0x41
const TRON_PAYLOAD_BYTES = 20

/** `T…`: base58 with a checksum, version 0x41. */
export function tronAddress(text: string): string | undefined {
  const decoded = decodeBase58AddressFormat(text)
  if (typeof decoded === 'string') return undefined
  return decoded.version === TRON_VERSION && decoded.payload.length === TRON_PAYLOAD_BYTES ? text : undefined
}

const BITCOIN_P2PKH = 0x00
const BITCOIN_P2SH = 0x05

/** `1…`, `3…`, `bc1q…` or `bc1p…`, Bitcoin mainnet only. */
export function bitcoinAddress(text: string): string | undefined {
  if (/^bc1/i.test(text)) return segwitAddress(text)
  const decoded = decodeBase58AddressFormat(text)
  if (typeof decoded === 'string' || decoded.payload.length !== 20) return undefined
  return decoded.version === BITCOIN_P2PKH || decoded.version === BITCOIN_P2SH ? text : undefined
}

const BECH32_ALPHABET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const BECH32_GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
const BECH32_CHECKSUM = 1
const BECH32M_CHECKSUM = 0x2bc830a3
/** "bc" as BIP 173 expands it: the high bits of each letter, a zero, then the low bits. */
const BC_EXPANDED = [3, 3, 0, 2, 3]

function polymod(values: number[]): number {
  let check = 1
  for (const value of values) {
    const top = check >>> 25
    check = ((check & 0x1ffffff) << 5) ^ value
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) check ^= BECH32_GENERATOR[i] as number
  }
  return check >>> 0
}

/** BIP 173 and BIP 350: version 0 (`bc1q`, 20 or 32 bytes) and version 1 (`bc1p`, 32 bytes). */
function segwitAddress(text: string): string | undefined {
  if (text !== text.toLowerCase() && text !== text.toUpperCase()) return undefined
  const address = text.toLowerCase()
  const data = [...address.slice(3)].map((c) => BECH32_ALPHABET.indexOf(c))
  if (data.includes(-1)) return undefined
  const version = data[0]
  const bytes = Math.floor(((data.length - 7) * 5) / 8)
  const expected =
    version === 0 && (bytes === 20 || bytes === 32)
      ? BECH32_CHECKSUM
      : version === 1 && bytes === 32
        ? BECH32M_CHECKSUM
        : undefined
  return expected !== undefined && polymod([...BC_EXPANDED, ...data]) === expected ? address : undefined
}

const TON_BOUNCEABLE = 0x11
const TON_NON_BOUNCEABLE = 0x51
const TON_ADDRESS_BYTES = 36

function crc16(bytes: Uint8Array): number {
  let crc = 0
  for (const byte of bytes) {
    crc ^= byte << 8
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
  }
  return crc
}

/** A TON account: its workchain (one signed byte, 0xff for the masterchain) and the hash of its contract. */
export interface TonAccount {
  workchain: number
  hash: Uint8Array
}

/**
 * `UQ…` for a TON account: the form that keeps the money even when the wallet has never been used. `EQ…` for a
 * contract, so a payment it cannot take comes back.
 */
export function writeTon({ workchain, hash }: TonAccount, contract = false): string {
  const bytes = new Uint8Array(TON_ADDRESS_BYTES)
  bytes[0] = contract ? TON_BOUNCEABLE : TON_NON_BOUNCEABLE
  bytes[1] = workchain
  bytes.set(hash, 2)
  const crc = crc16(bytes.subarray(0, 34))
  bytes[34] = crc >> 8
  bytes[35] = crc & 0xff
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
}

/** The account behind `UQ…`, `EQ…` or the raw `0:<hex>` form, mainnet only. */
export function tonAccount(text: string): TonAccount | undefined {
  const raw = /^(0|-1):([0-9a-f]{64})$/i.exec(text)
  if (raw) {
    const hash = Uint8Array.from((raw[2] as string).match(/../g) as string[], (h) => Number.parseInt(h, 16))
    return { workchain: raw[1] === '0' ? 0 : 0xff, hash }
  }
  if (!/^[\w+/-]{48}$/.test(text)) return undefined
  const bytes = Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
  const tag = bytes[0]
  if (bytes.length !== TON_ADDRESS_BYTES || (tag !== TON_BOUNCEABLE && tag !== TON_NON_BOUNCEABLE))
    return undefined
  const crc = crc16(bytes.subarray(0, 34))
  if (bytes[34] !== crc >> 8 || bytes[35] !== (crc & 0xff)) return undefined
  return { workchain: bytes[1] as number, hash: bytes.slice(2, 34) }
}

/**
 * A TON address in the form to pay. Always `UQ…`: coins sent to the `EQ…` form of a wallet that has never been used
 * bounce back to the sender.
 */
export function tonAddress(text: string): string | undefined {
  const account = tonAccount(text)
  return account && writeTon(account)
}

const SOLANA_KEY_BYTES = 32

/** A 32-byte key in base58. Solana has no checksum: a typo that still decodes cannot be told apart. */
export function solanaAddress(text: string): string | undefined {
  const bytes = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(text) ? base58ToBin(text) : 'invalid'
  return typeof bytes !== 'string' && bytes.length === SOLANA_KEY_BYTES ? text : undefined
}
