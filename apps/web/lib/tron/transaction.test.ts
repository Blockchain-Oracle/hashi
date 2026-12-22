import { TronWeb, type Types } from 'tronweb'
import { describe, expect, it } from 'vitest'
import { TRON_FEE_LIMIT_SUN } from '@/lib/constants/fees'
import { buildTronPayment, OtherAccountError, signedTronHex, type TronPayment } from './transaction'

/** Tron's own library, used only here: the bytes Hashi builds must be the ones it builds. */
const KEY = '1'.repeat(64)
const owner = TronWeb.address.fromPrivateKey(KEY) as string
const USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
const base: TronPayment = {
  owner,
  to: 'TNXoiAJ3dct8Fjg4M9fkLFh9S2v9TXc32G',
  token: USDT,
  amount: 100_000_000n,
  block: { id: '00000000054f4827ea7ad9dc533671eaf325ee43452cefef1477b25f7ec69a44', number: 89081895 },
  now: 1797920622000,
  expiration: 1797921222000,
  feeLimit: TRON_FEE_LIMIT_SUN,
}
const tronWeb = new TronWeb({ fullHost: 'https://unused.invalid', privateKey: KEY })
const CASES: [string, TronPayment][] = [
  ['USDT', base],
  ['USDT with a memo', { ...base, memo: `=:c:qrer62yyj5y6p8c7tdypr629hvyem2fezqqhpfmtd3/${owner}:27270645` }],
  ['TRX', { ...base, token: null, amount: 20_000_000n }],
  ['TRX with a memo', { ...base, token: null, amount: 1n, memo: '=:c:abc' }],
]

describe('Tron payments', () => {
  it.each(CASES)('builds the bytes tronweb builds: %s', (_name, payment) => {
    const ours = buildTronPayment(payment)
    // biome-ignore lint/suspicious/noExplicitAny: tronweb's helpers are loosely typed
    const pb = (tronWeb.utils.transaction as any).txJsonToPb(ours)
    // biome-ignore lint/suspicious/noExplicitAny: same
    expect((tronWeb.utils.transaction as any).txPbToRawDataHex(pb).toLowerCase()).toBe(ours.raw_data_hex)
    // biome-ignore lint/suspicious/noExplicitAny: same
    expect((tronWeb.utils.transaction as any).txPbToTxID(pb).replace(/^0x/, '')).toBe(ours.txID)
  })

  it('takes the paying account’s signature over these bytes', async () => {
    const tx = buildTronPayment(base)
    // biome-ignore lint/suspicious/noExplicitAny: tronweb signs its own type
    const signed = (await tronWeb.trx.sign(structuredClone(tx) as any, KEY)) as unknown as {
      signature: string[]
    }
    const hex = await signedTronHex(tx, signed.signature[0] as string)
    expect(hex).toContain(tx.raw_data_hex)
    expect(hex.endsWith((signed.signature[0] as string).toLowerCase())).toBe(true)
  })

  it('refuses another account’s signature, and one over other bytes', async () => {
    const tx = buildTronPayment(base)
    const other = buildTronPayment({ ...base, amount: 1n })
    const web = new TronWeb({ fullHost: 'https://unused.invalid' })
    const sign = async (t: typeof tx, key: string) => {
      const signed = await web.trx.sign(structuredClone(t) as unknown as Types.Transaction, key)
      return signed.signature[0] as string
    }
    await expect(signedTronHex(tx, await sign(other, KEY))).rejects.toBeInstanceOf(OtherAccountError)
    await expect(signedTronHex(tx, '00')).rejects.toBeInstanceOf(OtherAccountError)
  })

  it('refuses an address that is not Tron’s, and an amount of nothing', () => {
    expect(() => buildTronPayment({ ...base, to: '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2' })).toThrow()
    expect(() => buildTronPayment({ ...base, amount: 0n })).toThrow()
  })
})
