import { binToHex, decodeBase58AddressFormat, sha256, utf8ToBin } from '@bitauth/libauth'
import { hexToBigInt, recoverAddress } from 'viem'

/**
 * A Tron payment, built here from what the person reviewed: TRX or a token, to one address, with an optional memo. A
 * node only supplies the recent block it hangs on, so no server can change where the money goes. tronweb, Tron's own
 * library, does the same in ~500 KB; the tests check these bytes against it.
 *
 * Tron's transactions are Protocol Buffers (github.com/tronprotocol/protocol, core/Tron.proto): a field is its number
 * and type in one varint, then its value.
 */

export interface TronPayment {
  owner: string
  to: string
  /** The token's contract; null pays TRX itself. */
  token: string | null
  /** Base units (1 TRX = 1,000,000 sun). */
  amount: bigint
  memo?: string
  /** The recent block the payment refers to (`latestBlock` in ./node.ts). */
  block: { id: string; number: number }
  now: number
  /** The network refuses the payment after this. */
  expiration: number
  /** The most sun a token transfer may burn. */
  feeLimit: bigint
}

type ContractValue =
  | { owner_address: string; to_address: string; amount: number }
  | { owner_address: string; contract_address: string; data: string }

/** The shape Tron wallets sign: the readable fields, and the same thing as bytes. */
export interface TronTransaction {
  visible: false
  txID: string
  raw_data: {
    contract: {
      parameter: { value: ContractValue; type_url: string }
      type: 'TransferContract' | 'TriggerSmartContract'
    }[]
    ref_block_bytes: string
    ref_block_hash: string
    expiration: number
    timestamp: number
    data?: string
    fee_limit?: number
  }
  raw_data_hex: string
}

const TYPE_URL = 'type.googleapis.com/protocol.'
/** core/Tron.proto, ContractType. */
const CONTRACT_NUMBER = { TransferContract: 1, TriggerSmartContract: 31 } as const
/** `transfer(address,uint256)`. */
const TRANSFER_SELECTOR = 'a9059cbb'
const TRON_VERSION = 0x41

function varint(value: bigint): number[] {
  const bytes: number[] = []
  for (let rest = value; ; rest >>= 7n) {
    const low = Number(rest & 0x7fn)
    if (rest < 0x80n) return [...bytes, low]
    bytes.push(low | 0x80)
  }
}

const VARINT = 0
const BYTES = 2
function field(number: number, value: bigint | Uint8Array | number[]): number[] {
  if (typeof value === 'bigint') return [...varint(BigInt((number << 3) | VARINT)), ...varint(value)]
  return [...varint(BigInt((number << 3) | BYTES)), ...varint(BigInt(value.length)), ...value]
}

function fromHex(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (h) => Number.parseInt(h, 16))
}

/** The 21 bytes behind a `T…` address: 0x41, then the account. */
function addressBytes(address: string): Uint8Array {
  const decoded = decodeBase58AddressFormat(address)
  if (typeof decoded === 'string' || decoded.version !== TRON_VERSION || decoded.payload.length !== 20)
    throw new Error(`Not a Tron address: ${address}`)
  return Uint8Array.from([TRON_VERSION, ...decoded.payload])
}

function contractOf({ owner, to, token, amount }: TronPayment) {
  const from = addressBytes(owner)
  const target = addressBytes(to)
  if (token === null)
    return {
      type: 'TransferContract' as const,
      value: { owner_address: binToHex(from), to_address: binToHex(target), amount: Number(amount) },
      bytes: [...field(1, from), ...field(2, target), ...field(3, amount)],
    }
  const contract = addressBytes(token)
  const data = `${TRANSFER_SELECTOR}${binToHex(target.slice(1)).padStart(64, '0')}${amount.toString(16).padStart(64, '0')}`
  return {
    type: 'TriggerSmartContract' as const,
    value: { owner_address: binToHex(from), contract_address: binToHex(contract), data },
    bytes: [...field(1, from), ...field(2, contract), ...field(4, fromHex(data))],
  }
}

export function buildTronPayment(payment: TronPayment): TronTransaction {
  const { amount, memo, block, now, expiration, feeLimit, token } = payment
  if (amount <= 0n || amount > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Not an amount Tron can send')
  const contract = contractOf(payment)
  const refBytes = (block.number & 0xffff).toString(16).padStart(4, '0')
  const refHash = block.id.slice(16, 32)
  const data = memo ? utf8ToBin(memo) : undefined
  const typeUrl = `${TYPE_URL}${contract.type}`
  const raw = [
    ...field(1, fromHex(refBytes)),
    ...field(4, fromHex(refHash)),
    ...field(8, BigInt(expiration)),
    ...(data ? field(10, data) : []),
    ...field(11, [
      ...field(1, BigInt(CONTRACT_NUMBER[contract.type])),
      ...field(2, [...field(1, utf8ToBin(typeUrl)), ...field(2, contract.bytes)]),
    ]),
    ...field(14, BigInt(now)),
    ...(token === null ? [] : field(18, feeLimit)),
  ]
  const bytes = Uint8Array.from(raw)
  return {
    visible: false,
    txID: binToHex(sha256.hash(bytes)),
    raw_data: {
      contract: [{ parameter: { value: contract.value, type_url: typeUrl }, type: contract.type }],
      ref_block_bytes: refBytes,
      ref_block_hash: refHash,
      expiration,
      timestamp: now,
      ...(data ? { data: binToHex(data) } : {}),
      ...(token === null ? {} : { fee_limit: Number(feeLimit) }),
    },
    raw_data_hex: binToHex(bytes),
  }
}

/** The account that made a signature over this payment, or undefined when it is not a signature at all. */
async function signerOf(txID: string, signature: string): Promise<string | undefined> {
  if (!/^[0-9a-f]{130}$/i.test(signature)) return undefined
  const v = Number.parseInt(signature.slice(128), 16)
  const address = await recoverAddress({
    hash: `0x${txID}`,
    signature: {
      r: `0x${signature.slice(0, 64)}`,
      s: `0x${signature.slice(64, 128)}`,
      yParity: v >= 27 ? v - 27 : v,
    },
  }).catch(() => undefined)
  return address?.slice(2).toLowerCase()
}

/** Thrown when the wallet signed with an account other than the one that pays. */
export class OtherAccountError extends Error {}

/**
 * The signed payment as the network takes it. Only the wallet's signature is used, never the transaction it hands back,
 * and only when it is the paying account's own signature over exactly these bytes.
 */
export async function signedTronHex(transaction: TronTransaction, signature: string): Promise<string> {
  const plain = signature.replace(/^0x/, '')
  const owner = transaction.raw_data.contract[0]?.parameter.value.owner_address.slice(2)
  if ((await signerOf(transaction.txID, plain)) !== owner)
    throw new OtherAccountError('The wallet signed with another account')
  return binToHex(
    Uint8Array.from([...field(1, fromHex(transaction.raw_data_hex)), ...field(2, fromHex(plain))]),
  )
}

/** A `balanceOf(address)` argument for ./node.ts. */
export function addressArgument(address: string): string {
  return binToHex(addressBytes(address).slice(1)).padStart(64, '0')
}

/** The number in a contract's 32-byte answer. */
export function readUint(hex: string | undefined): bigint {
  return hex ? hexToBigInt(`0x${hex}`) : 0n
}
