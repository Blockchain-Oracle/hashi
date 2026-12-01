import {
  binToHex,
  decodeTransaction,
  encodeTransaction,
  hexToBin,
  type Output,
  type TransactionCommon,
} from '@bitauth/libauth'
import { BCH_ASSETS } from '@/lib/constants/assets'

/**
 * Gas on us, Bitcoin Cash side: what Hashi's fee coin agrees to pay for. Bitcoin Cash has no "fee payer" field, so
 * Hashi adds one of its own coins as an input and takes back what the fee leaves of it; the wallet signs only its
 * own coins. Hashi signs first, over every coin going in and every output (`SPONSOR_SIGHASH`), so the transaction
 * cannot be changed afterwards and the wallet sees Hashi's coin as already signed, like a Cauldron pool's.
 *
 * A request is refused unless Hashi's coin pays no more than the network fee, plus the few sats that keep the
 * person's own outputs above dust, at about 1 sat per byte. Pure checks here; the network ones (is this a live
 * bridge deposit?) and the budget live in the server wallet.
 */

/** Sponsoring ends when December does (UTC). */
export const SPONSOR_ENDS_AT = Date.UTC(2027, 0, 1)

/** SIGHASH_ALL | SIGHASH_UTXOS | SIGHASH_FORKID: Hashi's signature covers every output and every spent coin. */
export const SPONSOR_SIGHASH = 0x61

/** The smallest plain output nodes relay. */
export const DUST_SATS = 546n
/** A bought or changed token output carries 1,000 sats; a token-only wallet may not have them (PUSD ⇄ MUSD). */
export const TOKEN_OUTPUT_SATS = 1000n
/** What Hashi may add on top of the fee: two token outputs' sats and one dust top-up of the person's change. */
export const SPONSOR_EXTRA_SATS = 2n * TOKEN_OUTPUT_SATS + DUST_SATS
/** No single transaction costs Hashi more than this (a 100-pool Cauldron trade is about 20,000 sats). */
export const MAX_COST_PER_TX_SATS = 40_000n

/**
 * Bytes an input's unlocking script adds once signed. Hashi signs with Schnorr (65-byte signature + 33-byte key,
 * two pushes); a wallet might use ECDSA (up to 73 bytes), so its inputs are counted at the larger size and the fee
 * never falls under 1 sat per byte.
 */
export const SCHNORR_UNLOCK_BYTES = 100n
export const WALLET_UNLOCK_BYTES = 108n

/** The fee may run this far over 1 sat per byte (rounding, a wallet's shorter signature), never more. */
const FEE_SLACK_SATS = 300n

const TOKEN_CATEGORIES: ReadonlySet<string> = new Set(
  Object.values(BCH_ASSETS).flatMap((a): string[] => (a.category ? [a.category] : [])),
)

/** P2SH20 (`a914…87`) or P2SH32 (`aa20…87`): how Cauldron's pools are locked. */
export function isP2sh(lockingBytecode: Uint8Array) {
  const n = lockingBytecode.length
  return (
    (n === 23 &&
      lockingBytecode[0] === 0xa9 &&
      lockingBytecode[1] === 0x14 &&
      lockingBytecode[22] === 0x87) ||
    (n === 35 && lockingBytecode[0] === 0xaa && lockingBytecode[1] === 0x20 && lockingBytecode[34] === 0x87)
  )
}

/** A Cauldron pool input: already unlocked (its covenant needs no key), spending a P2SH coin of PUSD or MUSD. */
export function isPoolInput(input: TransactionCommon['inputs'][number], spent: Output | undefined) {
  return (
    input.unlockingBytecode.length > 0 &&
    spent !== undefined &&
    isP2sh(spent.lockingBytecode) &&
    spent.token !== undefined &&
    TOKEN_CATEGORIES.has(binToHex(spent.token.category))
  )
}

/**
 * Size once every input is signed: the encoded size plus an unlocking script for each input that has none yet
 * (Hashi's at Schnorr size, the wallet's at ECDSA size).
 */
export function signedSize(transaction: TransactionCommon, sponsorIndex: number | undefined): bigint {
  let size = BigInt(encodeTransaction(transaction).length)
  transaction.inputs.forEach((input, i) => {
    if (input.unlockingBytecode.length > 0) return
    size += i === sponsorIndex ? SCHNORR_UNLOCK_BYTES : WALLET_UNLOCK_BYTES
  })
  return size
}

export interface SponsorCoinRef {
  txid: string
  vout: number
  value: bigint
  lockingBytecode: Uint8Array
}

export interface SponsorCheck {
  sponsorIndex: number
  /** Sats Hashi's coin gives up: its value less what comes back to Hashi. */
  cost: bigint
  fee: bigint
  size: bigint
  /** A Cauldron trade (pool inputs present), or a plain payment whose first output must be a live bridge deposit. */
  kind: 'cauldron' | 'payment'
  /** Every input that arrives already unlocked: pools, and Hashi's own once signed. The server runs them in the VM. */
  preUnlocked: number[]
}

const outpointOf = (input: TransactionCommon['inputs'][number]) =>
  `${binToHex(input.outpointTransactionHash)}:${input.outpointIndex}`

/** The checks that need no network. Returns what the transaction costs Hashi, or why it is refused. */
export function checkSponsored(
  txHex: string,
  sourceOutputs: Output[],
  coin: SponsorCoinRef,
): SponsorCheck | string {
  const tx = decodeTransaction(hexToBin(txHex))
  if (typeof tx === 'string') return `Not a transaction: ${tx}`
  if (sourceOutputs.length !== tx.inputs.length) return 'One source output is needed per input'

  const coinKey = `${coin.txid}:${coin.vout}`
  const hashiLock = binToHex(coin.lockingBytecode)
  let sponsorIndex = -1
  for (const [i, input] of tx.inputs.entries()) {
    const spent = sourceOutputs[i] as Output
    if (outpointOf(input) === coinKey) {
      if (sponsorIndex !== -1) return "Hashi's coin is spent twice"
      sponsorIndex = i
      if (spent.valueSatoshis !== coin.value || binToHex(spent.lockingBytecode) !== hashiLock || spent.token)
        return "Hashi's coin is described wrongly"
      if (input.unlockingBytecode.length > 0) return "Hashi's input is already unlocked"
    } else if (binToHex(spent.lockingBytecode) === hashiLock) {
      return 'Only one of Hashi’s coins may go in'
    }
  }
  if (sponsorIndex === -1) return "Hashi's coin is not in this transaction"

  let back = 0n
  for (const output of tx.outputs) {
    if (binToHex(output.lockingBytecode) !== hashiLock) continue
    if (output.token) return 'Tokens may not be sent to Hashi'
    back += output.valueSatoshis
  }
  const cost = coin.value - back
  const inSats = sourceOutputs.reduce((sum, o) => sum + o.valueSatoshis, 0n)
  const outSats = tx.outputs.reduce((sum, o) => sum + o.valueSatoshis, 0n)
  const fee = inSats - outSats
  const size = signedSize(tx, sponsorIndex)

  if (fee < size) return `The fee (${fee} sats) is under 1 sat per byte of ${size}`
  if (fee > size + FEE_SLACK_SATS) return `The fee (${fee} sats) is more than this transaction needs`
  if (cost < 0n) return 'Hashi would receive more than it puts in'
  if (cost > fee + SPONSOR_EXTRA_SATS) return `Hashi would pay ${cost} sats, more than the network fee`
  if (cost > MAX_COST_PER_TX_SATS) return `Hashi pays at most ${MAX_COST_PER_TX_SATS} sats per transaction`

  const preUnlocked: number[] = []
  let pools = 0
  for (const [i, input] of tx.inputs.entries()) {
    if (i !== sponsorIndex && input.unlockingBytecode.length === 0) continue
    preUnlocked.push(i)
    if (i !== sponsorIndex && isPoolInput(input, sourceOutputs[i])) pools++
  }
  return { sponsorIndex, cost, fee, size, kind: pools > 0 ? 'cauldron' : 'payment', preUnlocked }
}
