import { randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import {
  binToHex,
  CashAddressType,
  createVirtualMachineBch2026,
  decodeTransaction,
  encodeCashAddress,
  encodeLockingBytecodeP2pkh,
  encodeTransaction,
  hash160,
  hexToBin,
  type Output,
  secp256k1,
  type TransactionCommon,
} from '@bitauth/libauth'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { BCH_ASSETS } from '@/lib/constants/assets'
import type { WalletAddress, WalletUtxo } from '../wallet'
import type { SponsorCoin } from './client'
import { checkSponsored, SPONSOR_EXTRA_SATS, SPONSOR_SIGHASH } from './policy'
import { signP2pkhInput } from './sign'

/**
 * Live check against Cauldron's Router (wss://router.riften.net): real builds of every trade Hashi makes, with
 * made-up coins (the Router builds without looking them up; nothing is signed for real or sent). Hashi's server is
 * played by the policy and the signer it runs. Each transaction is then signed by the "wallet" and checked whole in
 * the BCH VM: every pool's covenant, Hashi's signature and the wallet's. Run with LIVE_ROUTER=1.
 */

const key = (seed: number) => {
  const privateKey = new Uint8Array(32).fill(seed)
  const publicKey = secp256k1.derivePublicKeyCompressed(privateKey) as Uint8Array
  const payload = hash160(publicKey)
  return {
    privateKey,
    lockingHex: binToHex(encodeLockingBytecodeP2pkh(payload)),
    plain: encodeCashAddress({ payload, prefix: 'bitcoincash', type: CashAddressType.p2pkh }).address,
    token: encodeCashAddress({ payload, prefix: 'bitcoincash', type: CashAddressType.p2pkhWithTokens })
      .address,
  }
}
const person = key(7)
const hashi = key(9)
const ADDRESS: WalletAddress = { path: 'receive', index: 0, ...person }
const DEPOSIT = 'bitcoincash:qrdd5m5s72wzs4u373ux2fcpn02hw00u7v9wr8cex8'
const PUSD = BCH_ASSETS.PUSD.category

const signedBy = new Map<string, bigint>()
vi.mock('./client', async (original) => ({
  ...(await original<typeof import('./client')>()),
  reserveSponsorCoin: async (): Promise<SponsorCoin> => ({
    ticket: '00'.repeat(16),
    txid: binToHex(randomBytes(32)),
    vout: 0,
    value: 30_000n,
    lockingHex: hashi.lockingHex,
  }),
  sponsorSign: async (coin: SponsorCoin, txHex: string, sourceOutputs: Output[]) => {
    const check = checkSponsored(txHex, sourceOutputs, {
      txid: coin.txid,
      vout: coin.vout,
      value: coin.value,
      lockingBytecode: hexToBin(coin.lockingHex),
    })
    if (typeof check === 'string') throw new Error(`Hashi refused: ${check}`)
    const tx = decodeTransaction(hexToBin(txHex)) as TransactionCommon
    const signed = signP2pkhInput(tx, sourceOutputs, check.sponsorIndex, hashi.privateKey, SPONSOR_SIGHASH)
    const hex = binToHex(encodeTransaction(signed))
    signedBy.set(hex, check.cost)
    return hex
  },
}))

const { prepareBchBuy, prepareTokenBuy, prepareTokenSell, prepareTokenSwap } = await import(
  '../cauldron-trade'
)
const { routerSourceOutputs } = await import('./build')

const coin = (value: bigint, token?: { category: string; amount: bigint }): WalletUtxo => ({
  txid: binToHex(randomBytes(32)),
  vout: 0,
  value,
  height: 1,
  address: ADDRESS,
  ...(token ? { token } : {}),
})

const vm = createVirtualMachineBch2026()

function verify(trade: Awaited<ReturnType<typeof prepareTokenSell>>) {
  const outputs = routerSourceOutputs(trade.build)
  let tx = decodeTransaction(hexToBin(trade.build.unsigned_tx_hex)) as TransactionCommon
  for (const i of trade.build.inputs_to_sign) tx = signP2pkhInput(tx, outputs, i, person.privateKey, 0x41)
  const inSats = outputs.reduce((s, o) => s + o.valueSatoshis, 0n)
  const outSats = tx.outputs.reduce((s, o) => s + o.valueSatoshis, 0n)
  const size = BigInt(encodeTransaction(tx).length)
  const toPerson = tx.outputs
    .filter((o) => binToHex(o.lockingBytecode) === person.lockingHex)
    .map((o) => `${o.token ? `${o.token.amount} tokens` : 'BCH'} on ${o.valueSatoshis}`)
  return {
    verified: vm.verify({ sourceOutputs: outputs, transaction: tx }),
    pools: trade.build.route.pools,
    hashiPays: trade.hashiPays,
    fee: inSats - outSats,
    size,
    toPerson,
  }
}

const results: Record<string, unknown> = {}
afterAll(() => {
  console.table(results)
  if (process.env.LIVE_ROUTER_OUT)
    writeFileSync(
      process.env.LIVE_ROUTER_OUT,
      JSON.stringify(results, (_, v) => (typeof v === 'bigint' ? `${v}` : v), 1),
    )
})

describe.skipIf(!process.env.LIVE_ROUTER)('gas on us against the live Router', () => {
  it('PUSD → MUSD from a wallet holding no plain BCH at all', { timeout: 60_000 }, async () => {
    const trade = await prepareTokenSwap({
      from: 'PUSD',
      to: 'MUSD',
      amount: 5_000n,
      coins: [coin(1_000n, { category: PUSD, amount: 5_100n })],
      receive: ADDRESS,
    })
    const r = verify(trade)
    results['50 PUSD → MUSD, no BCH'] = r
    expect(r.verified).toBe(true)
    expect(trade.hashiPays).toBeGreaterThan(0n)
    expect(trade.hashiPays).toBeLessThanOrEqual(r.fee + SPONSOR_EXTRA_SATS)
  })

  it('PUSD → BCH, proceeds to the wallet', { timeout: 60_000 }, async () => {
    const trade = await prepareTokenSell({
      asset: 'PUSD',
      amount: 2_000n,
      coins: [coin(1_000n, { category: PUSD, amount: 2_000n })],
      receive: ADDRESS,
      proceedsTo: ADDRESS.plain,
    })
    const r = verify(trade)
    results['20 PUSD → BCH'] = r
    expect(r.verified).toBe(true)
    expect(trade.hashiPays).toBe(r.fee)
  })

  it('PUSD → BCH paid straight to a bridge deposit (one approval)', { timeout: 60_000 }, async () => {
    const trade = await prepareTokenSell({
      asset: 'PUSD',
      amount: 1_000n,
      coins: [coin(1_000n, { category: PUSD, amount: 1_000n })],
      receive: ADDRESS,
      proceedsTo: DEPOSIT,
    })
    const r = verify(trade)
    results['10 PUSD → deposit'] = r
    expect(r.verified).toBe(true)
    expect(trade.hashiPays).toBeGreaterThan(0n)
  })

  it('BCH → PUSD with all of the coins (finishing a swap in)', { timeout: 60_000 }, async () => {
    const trade = await prepareTokenBuy({ asset: 'PUSD', coins: [coin(2_400_000n)], receive: ADDRESS })
    const r = verify(trade)
    results['0.024 BCH → PUSD (all)'] = r
    expect(r.verified).toBe(true)
    expect(trade.hashiPays).toBeGreaterThan(0n)
  })

  it('BCH → MUSD for an exact amount, change back', { timeout: 60_000 }, async () => {
    const trade = await prepareBchBuy({
      asset: 'MUSD',
      amountSats: 500_000n,
      coins: [coin(3_000_000n)],
      receive: ADDRESS,
    })
    const r = verify(trade)
    results['0.005 BCH → MUSD'] = r
    expect(r.verified).toBe(true)
    expect(trade.hashiPays).toBeGreaterThan(0n)
  })
})
