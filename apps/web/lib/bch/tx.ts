import {
  binToHex,
  cashAddressToLockingBytecode,
  decodeTransaction,
  encodeTransaction,
  hexToBin,
  type Output,
  type TransactionCommon,
  utf8ToBin,
} from '@bitauth/libauth'
import { sourceOutputToRelay } from '@wizardconnect/core/hdwalletv1-serialize'
import type { DappConnectionManager } from '@wizardconnect/dapp'
import { askWallet } from './ask-wallet'
import { reserveSponsorCoin, type SponsorCoin, sponsorSign } from './sponsor/client'
import { signedSize } from './sponsor/policy'
import type { WalletUtxo } from './wallet'

/**
 * Plain Bitcoin Cash transactions the wallet signs over WizardConnect: a payment to a bridge deposit address, and a
 * THORChain deposit. THORChain's rules for a BCH deposit (dev docs; Bifrost `client_internal.go`): the sender is
 * input 0 and must be single-signature; the vault is output 0; the memo is an OP_RETURN of at most 80 bytes;
 * change returns to input 0's address; an RBF-signalling sequence is only seen once mined, so sequences stay final.
 */

/** The smallest P2PKH output nodes relay. */
export const DUST_SATS = 546n
/** A signed P2PKH input with a Schnorr signature: 36 outpoint + 1 + 100 unlocking + 4 sequence. */
const P2PKH_INPUT_BYTES = 141n
const P2PKH_OUTPUT_BYTES = 34n
const TX_OVERHEAD_BYTES = 10n
const FEE_SATS_PER_BYTE = 1n
const FINAL_SEQUENCE = 0xffffffff
const MAX_MEMO_BYTES = 80

export interface Payment {
  address: string
  value: bigint
}

export interface PlannedTx {
  /** The wallet's coins: inputs 0 to n-1. */
  coins: WalletUtxo[]
  hex: string
  /** The network fee the wallet pays (0 when Hashi pays it). */
  feeSats: bigint
  changeSats: bigint
  sizeBytes: bigint
  /** Gas on us: Hashi's fee coin is the last input, already signed by Hashi in `hex`; `cost` is what it pays. */
  sponsor?: { index: number; output: Output; cost: bigint }
}

export function lockingBytecode(address: string): Uint8Array {
  const result = cashAddressToLockingBytecode(address)
  if (typeof result === 'string') throw new Error(`Not a valid Bitcoin Cash address: ${address}`)
  return result.bytecode
}

/** OP_RETURN with one data push. */
export function opReturnScript(memo: string): Uint8Array {
  const data = utf8ToBin(memo)
  if (data.length > MAX_MEMO_BYTES)
    throw new Error(`The memo is ${data.length} bytes; THORChain allows at most 80`)
  const push = data.length <= 75 ? Uint8Array.of(data.length) : Uint8Array.of(0x4c, data.length)
  return Uint8Array.from([0x6a, ...push, ...data])
}

function outputBytes(script: Uint8Array) {
  return 8n + 1n + BigInt(script.length)
}

/** The longest payment script a bridge can ask for: a P2SH32 deposit address (35 bytes; P2PKH is 25). */
const LONGEST_PAYMENT_SCRIPT_BYTES = 35n
/** THORChain's longest memo as an OP_RETURN: the opcode, OP_PUSHDATA1 and its length, then 80 bytes. */
const LONGEST_MEMO_SCRIPT_BYTES = 3n + BigInt(MAX_MEMO_BYTES)

/**
 * Max for a BCH payment to a bridge: what `planPayment` can always pay from these coins. That is every plain coin in,
 * no change, and room for the longest deposit address and memo either bridge uses, so it holds whichever route is
 * picked (on a NEAR payment, ~100 sats more than the exact fee go to the miner). Each coin adds 141 bytes, so a
 * wallet whose BCH sits in many coins keeps back more. Zero when the coins can't pay more than dust.
 */
export function maxPayment(coins: WalletUtxo[]): bigint {
  const plain = coins.filter((c) => !c.token)
  const total = plain.reduce((sum, c) => sum + c.value, 0n)
  const bytes =
    TX_OVERHEAD_BYTES +
    (8n + 1n + LONGEST_PAYMENT_SCRIPT_BYTES) +
    (8n + 1n + LONGEST_MEMO_SCRIPT_BYTES) +
    P2PKH_INPUT_BYTES * BigInt(plain.length)
  const max = total - bytes * FEE_SATS_PER_BYTE
  return max >= DUST_SATS ? max : 0n
}

/**
 * Pays `payments` (in order, so the first is output 0) from plain BCH coins, adds an optional OP_RETURN memo, and
 * returns change to the first coin's address. Coins with tokens are never used. Fee: 1 sat per byte of the signed
 * size; change below dust is left to the miner. `first`: a coin at this address, when there is one, becomes input 0
 * (THORChain refunds to the address of input 0).
 */
export function planPayment(params: {
  coins: WalletUtxo[]
  payments: Payment[]
  memo?: string
  first?: string
}): PlannedTx {
  const byValue = params.coins.filter((c) => !c.token).sort((a, b) => (a.value > b.value ? -1 : 1))
  const preferred = byValue.filter((c) => c.address.plain === params.first)
  const pool = [...preferred, ...byValue.filter((c) => c.address.plain !== params.first)]
  const scripts = params.payments.map((p) => ({ script: lockingBytecode(p.address), value: p.value }))
  const memo = params.memo === undefined ? undefined : opReturnScript(params.memo)
  const paying = scripts.reduce((sum, s) => sum + s.value, 0n)
  const fixedBytes =
    TX_OVERHEAD_BYTES +
    scripts.reduce((sum, s) => sum + outputBytes(s.script), 0n) +
    (memo ? outputBytes(memo) : 0n)

  const chosen: WalletUtxo[] = []
  let total = 0n
  for (const coin of pool) {
    chosen.push(coin)
    total += coin.value
    const size = fixedBytes + P2PKH_INPUT_BYTES * BigInt(chosen.length) + P2PKH_OUTPUT_BYTES
    if (total >= paying + size * FEE_SATS_PER_BYTE) break
  }
  const first = chosen[0]
  if (!first) throw new Error('No Bitcoin Cash to pay with')

  const sizeWithChange = fixedBytes + P2PKH_INPUT_BYTES * BigInt(chosen.length) + P2PKH_OUTPUT_BYTES
  const sizeWithout = sizeWithChange - P2PKH_OUTPUT_BYTES
  let change = total - paying - sizeWithChange * FEE_SATS_PER_BYTE
  let size = sizeWithChange
  if (change < DUST_SATS) {
    change = 0n
    size = sizeWithout
    if (total < paying + sizeWithout * FEE_SATS_PER_BYTE) {
      throw new Error('Not enough Bitcoin Cash for this payment and its network fee')
    }
  }

  const outputs = [
    ...scripts.map((s) => ({ lockingBytecode: s.script, valueSatoshis: s.value })),
    ...(memo ? [{ lockingBytecode: memo, valueSatoshis: 0n }] : []),
    ...(change > 0n ? [{ lockingBytecode: hexToBin(first.address.lockingHex), valueSatoshis: change }] : []),
  ]
  const inputs = chosen.map((c) => ({
    outpointTransactionHash: hexToBin(c.txid),
    outpointIndex: c.vout,
    sequenceNumber: FINAL_SEQUENCE,
    unlockingBytecode: new Uint8Array(),
  }))
  const hex = binToHex(encodeTransaction({ version: 2, locktime: 0, inputs, outputs }))
  return { coins: chosen, hex, feeSats: total - paying - change, changeSats: change, sizeBytes: size }
}

const coinOutput = (c: WalletUtxo): Output => ({
  valueSatoshis: c.value,
  lockingBytecode: hexToBin(c.address.lockingHex),
})

/** A Bitcoin Cash payment, with or without Hashi's fee coin: what goes to the wallet and to Hashi's server. */
interface PaymentParams {
  coins: WalletUtxo[]
  payments: Payment[]
  memo?: string
  first?: string
}

/**
 * The same payment with Hashi's fee coin as the last input: the wallet's coins cover only the payments, and
 * whatever the fee leaves of Hashi's coin goes back to Hashi in the last output. The person's change keeps every
 * sat (lifted to dust if it would fall under). Unsigned; throws when the wallet's coins can't cover the payments.
 */
export function planSponsoredPayment(
  params: PaymentParams,
  coin: SponsorCoin,
): { coins: WalletUtxo[]; tx: TransactionCommon; sourceOutputs: Output[]; cost: bigint; change: bigint } {
  const byValue = params.coins.filter((c) => !c.token).sort((a, b) => (a.value > b.value ? -1 : 1))
  const preferred = byValue.filter((c) => c.address.plain === params.first)
  const pool = [...preferred, ...byValue.filter((c) => c.address.plain !== params.first)]
  const paying = params.payments.reduce((sum, p) => sum + p.value, 0n)
  const chosen: WalletUtxo[] = []
  let total = 0n
  for (const c of pool) {
    if (total >= paying) break
    chosen.push(c)
    total += c.value
  }
  const first = chosen[0]
  if (!first || total < paying) throw new Error('Not enough Bitcoin Cash for this payment')
  const change = total - paying
  const kept = change === 0n ? 0n : change >= DUST_SATS ? change : DUST_SATS
  const memo = params.memo === undefined ? undefined : opReturnScript(params.memo)
  const hashi = hexToBin(coin.lockingHex)
  const tx: TransactionCommon = {
    version: 2,
    locktime: 0,
    inputs: [...chosen, coin].map((c) => ({
      outpointTransactionHash: hexToBin(c.txid),
      outpointIndex: c.vout,
      sequenceNumber: FINAL_SEQUENCE,
      unlockingBytecode: new Uint8Array(),
    })),
    outputs: [
      ...params.payments.map((p) => ({
        lockingBytecode: lockingBytecode(p.address),
        valueSatoshis: p.value,
      })),
      ...(memo ? [{ lockingBytecode: memo, valueSatoshis: 0n }] : []),
      ...(kept > 0n ? [{ lockingBytecode: hexToBin(first.address.lockingHex), valueSatoshis: kept }] : []),
      { lockingBytecode: hashi, valueSatoshis: 0n },
    ],
  }
  const sponsorIndex = chosen.length
  const fee = signedSize(tx, sponsorIndex)
  const back = coin.value - fee - (kept - change)
  if (back < DUST_SATS) throw new Error("Hashi's fee coin is too small for this payment")
  const outputs = tx.outputs.map((o, i) => (i === tx.outputs.length - 1 ? { ...o, valueSatoshis: back } : o))
  return {
    coins: chosen,
    tx: { ...tx, outputs },
    sourceOutputs: [...chosen.map(coinOutput), { valueSatoshis: coin.value, lockingBytecode: hashi }],
    cost: coin.value - back,
    change: kept,
  }
}

/** What Hashi's coin must hold to pay for a payment from this many wallet coins (and a dust top-up). */
export const paymentSponsorMin = (coins: number) =>
  TX_OVERHEAD_BYTES + 141n * BigInt(coins + 1) + 4n * 44n + 2n * DUST_SATS

/**
 * A payment whose network fee Hashi pays when it can (gas on us), signed by Hashi and ready for the wallet; otherwise
 * `planPayment`'s, with the fee from the wallet's own coins.
 */
export async function preparePayment(params: PaymentParams): Promise<PlannedTx> {
  // A payment takes the largest coins first, so a handful at most in practice.
  const plain = Math.min(params.coins.filter((c) => !c.token).length, 20)
  const coin = await reserveSponsorCoin(paymentSponsorMin(plain))
  if (coin) {
    try {
      const planned = planSponsoredPayment(params, coin)
      const unsigned = binToHex(encodeTransaction(planned.tx))
      const signed = await sponsorSign(coin, unsigned, planned.sourceOutputs)
      if (signed) {
        const index = planned.coins.length
        return {
          coins: planned.coins,
          hex: signed,
          feeSats: 0n,
          changeSats: planned.change,
          sizeBytes: signedSize(planned.tx, index),
          sponsor: { index, output: planned.sourceOutputs[index] as Output, cost: planned.cost },
        }
      }
    } catch {
      // The wallet's coins can't cover it this way, or Hashi's coin is too small: the plain payment below.
    }
  }
  return planPayment(params)
}

/**
 * Ask the wallet to sign its own inputs of a planned transaction (with Hashi's fee coin, every input but the last,
 * which Hashi has signed). Hashi broadcasts the result itself.
 */
export async function signPlanned(
  manager: DappConnectionManager,
  planned: PlannedTx,
  prompt: string,
): Promise<string> {
  const decoded = decodeTransaction(hexToBin(planned.hex))
  if (typeof decoded === 'string') throw new Error(`The payment could not be read: ${decoded}`)
  const spent: Output[] = [
    ...planned.coins.map(coinOutput),
    ...(planned.sponsor ? [planned.sponsor.output] : []),
  ]
  const sourceOutputs = decoded.inputs.map((input, i) =>
    sourceOutputToRelay({
      outpointTransactionHash: input.outpointTransactionHash,
      outpointIndex: input.outpointIndex,
      unlockingBytecode: input.unlockingBytecode,
      sequenceNumber: input.sequenceNumber,
      ...(spent[i] as Output),
    }),
  )
  const inputPaths = planned.coins.map((c, i): [number, string, number] => [
    i,
    c.address.path,
    c.address.index,
  ])
  return askWallet(
    manager,
    {
      transaction: { transaction: planned.hex, sourceOutputs, broadcast: false, userPrompt: prompt },
      inputPaths,
    },
    { unsigned: planned.hex, sourceOutputs: spent, walletInputs: planned.coins.map((_, i) => i) },
  )
}
