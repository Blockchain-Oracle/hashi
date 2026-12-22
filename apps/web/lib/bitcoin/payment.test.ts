import * as btc from '@scure/btc-signer'
import { pubECDSA, pubSchnorr } from '@scure/btc-signer/utils.js'
import { describe, expect, it } from 'vitest'
import {
  buildBitcoinPayment,
  finishBitcoinPayment,
  NotEnoughBitcoinError,
  OtherPaymentError,
  UnknownAddressError,
} from './payment'

const key = new Uint8Array(32).fill(7)
const pub = pubECDSA(key)
const to = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
const coin = (value: number, n: number, confirmed = true) => ({
  txid: String(n).repeat(64),
  vout: 0,
  value,
  confirmed,
})
const KINDS = {
  'native SegWit': btc.p2wpkh(pub).address as string,
  'nested SegWit': btc.p2sh(btc.p2wpkh(pub)).address as string,
  Taproot: btc.p2tr(pubSchnorr(key)).address as string,
}
const base = { publicKey: Buffer.from(pub).toString('hex'), to, sats: 50_000n, feeRate: 1.2 }

/** What a wallet does with the request. */
function sign(psbt: string, finish = false) {
  const tx = btc.Transaction.fromPSBT(Uint8Array.from(atob(psbt), (c) => c.charCodeAt(0)))
  tx.sign(key)
  if (finish) tx.finalize()
  return btoa(String.fromCharCode(...tx.toPSBT()))
}

describe('Bitcoin payments', () => {
  it.each(Object.entries(KINDS))(
    'pays the exact amount, the rest back to the wallet: %s',
    async (_kind, address) => {
      const built = await buildBitcoinPayment({ ...base, address, coins: [coin(30_000, 1), coin(40_000, 2)] })
      expect(built.inputs).toBe(2)
      expect(built.fee).toBeGreaterThan(200n)
      expect(built.fee).toBeLessThan(700n)
      for (const finished of [false, true]) {
        const { hex: raw, txid } = await finishBitcoinPayment(built, sign(built.psbt, finished))
        const tx = btc.Transaction.fromRaw(Uint8Array.from(Buffer.from(raw, 'hex')), {
          allowUnknownInputs: true,
        })
        expect(tx.id).toBe(txid)
        const outputs = Array.from({ length: tx.outputsLength }, (_, i) => [
          tx.getOutputAddress(i),
          tx.getOutput(i).amount,
        ])
        expect(outputs).toContainEqual([to, 50_000n])
        expect(outputs).toContainEqual([address, 70_000n - 50_000n - built.fee])
      }
    },
  )

  it('spends coins already in a block first, and as few as it can', async () => {
    const waiting = [4, 5, 6, 7].map((n) => coin(40_000, n, false))
    const coins = [coin(30_000, 1), ...waiting, coin(5_000_000, 2)]
    const built = await buildBitcoinPayment({
      ...base,
      address: KINDS['native SegWit'],
      sats: 100_000n,
      coins,
    })
    expect(built.inputs).toBe(1)
    const spent = btc.Transaction.fromPSBT(Uint8Array.from(atob(built.psbt), (c) => c.charCodeAt(0)))
    expect(Buffer.from(spent.getInput(0).txid ?? []).toString('hex')).toBe('2'.repeat(64))
  })

  it('never spends a small Taproot coin: it may be an inscription', async () => {
    const coins = [coin(546, 1), coin(10_000, 2), coin(90_000, 3)]
    const built = await buildBitcoinPayment({ ...base, address: KINDS.Taproot, coins })
    expect(built.inputs).toBe(1)
    await expect(
      buildBitcoinPayment({ ...base, address: KINDS.Taproot, coins: coins.slice(0, 2) }),
    ).rejects.toBeInstanceOf(NotEnoughBitcoinError)
  })

  it('refuses an address that is not the key’s, too little money, and another payment signed', async () => {
    const address = KINDS['native SegWit']
    await expect(
      buildBitcoinPayment({ ...base, address: to, coins: [coin(90_000, 1)] }),
    ).rejects.toBeInstanceOf(UnknownAddressError)
    await expect(buildBitcoinPayment({ ...base, address, coins: [coin(50_000, 1)] })).rejects.toBeInstanceOf(
      NotEnoughBitcoinError,
    )
    const [ours, other] = await Promise.all(
      [50_000n, 60_000n].map((sats) =>
        buildBitcoinPayment({ ...base, address, sats, coins: [coin(90_000, 1)] }),
      ),
    )
    if (!ours || !other) throw new Error('not built')
    await expect(finishBitcoinPayment(ours, sign(other.psbt))).rejects.toBeInstanceOf(OtherPaymentError)
  })
})
