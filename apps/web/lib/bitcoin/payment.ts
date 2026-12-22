import type { Transaction } from '@scure/btc-signer'
import type { BitcoinCoin } from './api'

/**
 * A Bitcoin payment for a wallet that only signs (Phantom, and others that follow Bitcoin's wallet standard). The other
 * wallets build and send their own.
 */

/** Coins this small on a Taproot address may be inscriptions, worth more than their sats: never spent. */
const COLLECTIBLE_SATS = 10_000

/** The wallet's address and public key do not belong together, or it is a kind Hashi cannot spend from. */
export class UnknownAddressError extends Error {}
export class NotEnoughBitcoinError extends Error {}

/** Loaded with the first payment: most visits never need it. */
const library = () => import('@scure/btc-signer')

function fromHex(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (h) => Number.parseInt(h, 16))
}
function toBase64(bytes: Uint8Array): string {
  return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''))
}
function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
}

/** How coins at this address are spent. The address is worked out again from the key, so a mismatch stops here. */
async function spendingFrom(address: string, publicKey: string) {
  const btc = await library()
  const key = fromHex(publicKey)
  const xOnly = key.length === 32 ? key : key.slice(1)
  const kinds = [() => btc.p2wpkh(key), () => btc.p2sh(btc.p2wpkh(key)), () => btc.p2tr(xOnly)]
  for (const kind of kinds) {
    try {
      const payment = kind()
      if (payment.address === address) return payment
    } catch {
      // A 32-byte key fits Taproot only.
    }
  }
  throw new UnknownAddressError('Hashi cannot spend from this Bitcoin address')
}

export interface BitcoinPayment {
  /** What the wallet signs, base64. */
  psbt: string
  /** How many coins it spends: the wallet signs each. */
  inputs: number
  fee: bigint
}

export async function buildBitcoinPayment(input: {
  address: string
  publicKey: string
  to: string
  sats: bigint
  coins: BitcoinCoin[]
  /** Sats per virtual byte. */
  feeRate: number
}): Promise<BitcoinPayment> {
  const btc = await library()
  const { address, to, sats } = input
  const from = await spendingFrom(address, input.publicKey)
  const taproot = address.startsWith('bc1p')
  const spendable = input.coins
    .filter((c) => !taproot || c.value > COLLECTIBLE_SATS)
    // Coins already in a block first: one still on its way can be replaced, and would take this payment with it.
    .sort((a, b) => Number(b.confirmed) - Number(a.confirmed) || b.value - a.value)
    .map((coin) => ({
      txid: coin.txid,
      index: coin.vout,
      witnessUtxo: { script: from.script, amount: BigInt(coin.value) },
      ...('redeemScript' in from && from.redeemScript ? { redeemScript: from.redeemScript } : {}),
      ...('tapInternalKey' in from && from.tapInternalKey ? { tapInternalKey: from.tapInternalKey } : {}),
    }))
  // "Oldest" is the library's word for "in the order given".
  const chosen = btc.selectUTXO(spendable, [{ address: to, amount: sats }], 'accumOldest', {
    changeAddress: address,
    feePerByte: BigInt(Math.ceil(input.feeRate)),
    bip69: false,
    createTx: true,
  })
  if (!chosen?.tx) throw new NotEnoughBitcoinError('Not enough Bitcoin for this payment and its network fee')
  const { tx } = chosen
  return { psbt: toBase64(tx.toPSBT()), inputs: tx.inputsLength, fee: tx.fee }
}

/** Every coin spent and every output paid, in order: what must be the same before and after signing. */
function shape(tx: Transaction): string {
  const hex = (bytes?: Uint8Array) => Array.from(bytes ?? [], (b) => b.toString(16).padStart(2, '0')).join('')
  const spent = Array.from({ length: tx.inputsLength }, (_, i) => {
    const { txid, index } = tx.getInput(i)
    return `${hex(txid)}:${index}`
  })
  const paid = Array.from({ length: tx.outputsLength }, (_, i) => {
    const { script, amount } = tx.getOutput(i)
    return `${hex(script)}=${amount}`
  })
  return [...spent, ...paid].join()
}

/** Thrown when the wallet hands back another payment than the one it was asked to sign. */
export class OtherPaymentError extends Error {}

/** The signed payment ready to send, checked to be the one that was built. */
export async function finishBitcoinPayment(
  built: BitcoinPayment,
  signed: string,
): Promise<{ hex: string; txid: string }> {
  const btc = await library()
  const tx = btc.Transaction.fromPSBT(fromBase64(signed))
  if (shape(tx) !== shape(btc.Transaction.fromPSBT(fromBase64(built.psbt))))
    throw new OtherPaymentError('The wallet signed another payment')
  // Some wallets finish the coins they sign, others leave that to the page.
  if (!tx.isFinal) tx.finalize()
  return { hex: tx.hex, txid: tx.id }
}
