import { type TonAccount, tonAccount, writeTon } from '@/lib/address'
import { TON_TOKEN_ATTACHED } from '@/lib/constants/fees'

/**
 * What a TON wallet is asked to send. GRAM goes straight to the address; a token is an instruction to the person's own
 * token account (TEP-74, `transfer`), written here as TON's cell format. @ton/core does the same in ~250 KB; the tests
 * check these bytes against it.
 */

/** One message of a TON Connect `sendTransaction` request. */
export interface TonMessage {
  address: string
  /** Nanogram. */
  amount: string
  /** A bag of cells, base64. */
  payload?: string
}

const JETTON_TRANSFER = 0x0f8a7ea5n
/** Asks the receiving token account to tell its owner; it costs next to nothing. */
const FORWARD_NANOGRAM = 1n

class Bits {
  readonly bits: number[] = []

  uint(value: bigint, size: number): this {
    for (let i = size - 1; i >= 0; i--) this.bits.push(Number((value >> BigInt(i)) & 1n))
    return this
  }

  /** `VarUInteger 16`: how many bytes, then the bytes. */
  coins(value: bigint): this {
    const bytes = value === 0n ? 0 : Math.ceil(value.toString(16).length / 2)
    return this.uint(BigInt(bytes), 4).uint(value, bytes * 8)
  }

  /** `addr_std`, no anycast. */
  address({ workchain, hash }: TonAccount): this {
    this.uint(0b100n, 3).uint(BigInt(workchain), 8)
    for (const byte of hash) this.uint(BigInt(byte), 8)
    return this
  }
}

function crc32c(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of bytes) {
    crc ^= byte
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >>> 1) ^ 0x82f63b78 : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

/** One cell without references, as a bag of cells: the header, the cell, and a checksum. */
function writeCell({ bits }: Bits): string {
  const size = bits.length
  const full = Math.floor(size / 8)
  const padded = size % 8 === 0 ? bits : [...bits, 1, ...Array(7 - (size % 8)).fill(0)]
  const data = Uint8Array.from({ length: padded.length / 8 }, (_, i) =>
    Number.parseInt(padded.slice(i * 8, i * 8 + 8).join(''), 2),
  )
  const cell = [0, full + data.length, ...data]
  const bag = Uint8Array.from([0xb5, 0xee, 0x9c, 0x72, 0x41, 1, 1, 1, 0, cell.length, 0, ...cell])
  const crc = crc32c(bag)
  const bytes = [...bag, crc & 0xff, (crc >>> 8) & 0xff, (crc >>> 16) & 0xff, crc >>> 24]
  return btoa(String.fromCharCode(...bytes))
}

function account(address: string): TonAccount {
  const read = tonAccount(address)
  if (!read) throw new Error(`Not a TON address: ${address}`)
  return read
}

/** GRAM itself, to an address that may never have been used (`UQ…`). */
export function gramPayment(to: string, amount: bigint): TonMessage {
  return { address: writeTon(account(to)), amount: amount.toString() }
}

/** A token: `from` is the person's own account for it, `owner` their wallet, which gets the unused GRAM back. */
export function tokenPayment(input: {
  from: string
  owner: string
  to: string
  amount: bigint
  queryId: bigint
}): TonMessage {
  const body = new Bits()
    .uint(JETTON_TRANSFER, 32)
    .uint(input.queryId, 64)
    .coins(input.amount)
    .address(account(input.to))
    .address(account(input.owner))
    .uint(0n, 1)
    .coins(FORWARD_NANOGRAM)
    .uint(0n, 1)
  return {
    address: writeTon(account(input.from), true),
    amount: TON_TOKEN_ATTACHED.toString(),
    payload: writeCell(body),
  }
}
