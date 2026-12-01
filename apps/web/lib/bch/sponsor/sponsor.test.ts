import {
  binToHex,
  createVirtualMachineBch2026,
  decodeTransaction,
  encodeLockingBytecodeP2pkh,
  encodeTransaction,
  hash160,
  hexToBin,
  type Output,
  secp256k1,
  type TransactionCommon,
} from '@bitauth/libauth'
import { describe, expect, it } from 'vitest'
import type { RouterBuild } from '@/lib/providers/cauldron'
import { ROUTER_BUILD_FOR_CONTRACT_COIN } from '../arrival/router-build.fixture'
import { planSponsoredPayment } from '../tx'
import type { WalletAddress, WalletUtxo } from '../wallet'
import { routerSourceOutputs, sponsorRouterBuild } from './build'
import type { SponsorCoin } from './client'
import { checkSponsored, DUST_SATS, SPONSOR_EXTRA_SATS, SPONSOR_SIGHASH } from './policy'
import { signP2pkhInput } from './sign'

const vm = createVirtualMachineBch2026()

function party(seed: number) {
  const privateKey = new Uint8Array(32).fill(seed)
  const publicKey = secp256k1.derivePublicKeyCompressed(privateKey) as Uint8Array
  const lockingBytecode = encodeLockingBytecodeP2pkh(hash160(publicKey))
  return { privateKey, lockingBytecode, lockingHex: binToHex(lockingBytecode) }
}
const person = party(7)
const hashi = party(9)

const ADDRESS: WalletAddress = {
  path: 'receive',
  index: 0,
  plain: 'bitcoincash:placeholder',
  token: 'bitcoincash:placeholder',
  lockingHex: person.lockingHex,
}
// NEAR Intents' published BCH treasury address, used only as a well-formed payee.
const VAULT = 'bitcoincash:qrdd5m5s72wzs4u373ux2fcpn02hw00u7v9wr8cex8'

const coin = (value: bigint, vout = 0): WalletUtxo => ({
  txid: 'ab'.repeat(32),
  vout,
  value,
  height: 1,
  address: ADDRESS,
})
const hashiCoin = (value = 30_000n): SponsorCoin => ({
  ticket: '00'.repeat(16),
  txid: 'cd'.repeat(32),
  vout: 3,
  value,
  lockingHex: hashi.lockingHex,
})
const ref = (c: SponsorCoin) => ({
  txid: c.txid,
  vout: c.vout,
  value: c.value,
  lockingBytecode: hexToBin(c.lockingHex),
})

const decode = (hex: string) => decodeTransaction(hexToBin(hex)) as TransactionCommon
const sum = (values: bigint[]) => values.reduce((a, b) => a + b, 0n)

/** Hashi signs first (0x61), then the wallet signs its inputs (0x41), as in a real swap; the VM checks it all. */
function signAll(tx: TransactionCommon, outputs: Output[], sponsorIndex: number, walletInputs: number[]) {
  let signed = signP2pkhInput(tx, outputs, sponsorIndex, hashi.privateKey, SPONSOR_SIGHASH)
  for (const i of walletInputs) signed = signP2pkhInput(signed, outputs, i, person.privateKey, 0x41)
  return signed
}

describe('gas on us: a plain BCH payment', () => {
  it('pays the bridge from the wallet, the fee from Hashi, and keeps every sat of the change', () => {
    const c = hashiCoin()
    const plan = planSponsoredPayment(
      { coins: [coin(60_000n), coin(50_000n, 1)], payments: [{ address: VAULT, value: 100_000n }] },
      c,
    )
    expect(plan.coins).toHaveLength(2)
    expect(plan.change).toBe(10_000n)
    const hex = binToHex(encodeTransaction(plan.tx))
    const check = checkSponsored(hex, plan.sourceOutputs, ref(c))
    if (typeof check === 'string') throw new Error(check)
    expect(check.kind).toBe('payment')
    expect(check.sponsorIndex).toBe(2)
    expect(check.cost).toBe(check.fee)
    expect(plan.cost).toBe(check.fee)
    const signed = signAll(plan.tx, plan.sourceOutputs, 2, [0, 1])
    expect(vm.verify({ sourceOutputs: plan.sourceOutputs, transaction: signed })).toBe(true)
    // The fee really is ~1 sat per byte of the signed transaction.
    const size = BigInt(encodeTransaction(signed).length)
    expect(check.fee).toBeGreaterThanOrEqual(size)
    expect(check.fee - size).toBeLessThan(20n)
  })

  it('sends the whole balance (Max) with no change output', () => {
    const plan = planSponsoredPayment(
      { coins: [coin(40_000n), coin(25_000n, 1)], payments: [{ address: VAULT, value: 65_000n }] },
      hashiCoin(),
    )
    expect(plan.change).toBe(0n)
    // vault + Hashi's change only
    expect(plan.tx.outputs).toHaveLength(2)
  })

  it('lifts change under dust to dust, at Hashi’s cost', () => {
    const c = hashiCoin()
    const plan = planSponsoredPayment(
      { coins: [coin(100_100n)], payments: [{ address: VAULT, value: 100_000n }] },
      c,
    )
    expect(plan.change).toBe(DUST_SATS)
    const check = checkSponsored(binToHex(encodeTransaction(plan.tx)), plan.sourceOutputs, ref(c))
    if (typeof check === 'string') throw new Error(check)
    expect(check.cost).toBe(check.fee + DUST_SATS - 100n)
  })

  it('keeps the wallet’s coin first (THORChain refunds to input 0) and Hashi’s last', () => {
    const plan = planSponsoredPayment(
      {
        coins: [coin(90_000n), { ...coin(50_000n, 1), address: { ...ADDRESS, plain: 'bitcoincash:first' } }],
        payments: [{ address: VAULT, value: 40_000n }],
        memo: '=:BASE.USDC:0x0000000000000000000000000000000000000001:1',
        first: 'bitcoincash:first',
      },
      hashiCoin(),
    )
    expect(plan.tx.inputs[0]?.outpointIndex).toBe(1)
    expect(binToHex(plan.tx.inputs.at(-1)?.outpointTransactionHash ?? new Uint8Array())).toBe('cd'.repeat(32))
    expect(plan.tx.outputs[1]?.lockingBytecode[0]).toBe(0x6a)
  })
})

describe('gas on us: what Hashi refuses', () => {
  const c = hashiCoin()
  const plan = planSponsoredPayment(
    { coins: [coin(200_000n)], payments: [{ address: VAULT, value: 100_000n }] },
    c,
  )
  const withOutputs = (outputs: TransactionCommon['outputs']) =>
    binToHex(encodeTransaction({ ...plan.tx, outputs }))

  it('a transaction that takes more of Hashi’s coin than the fee', () => {
    const outputs = plan.tx.outputs.map((o, i) =>
      i === plan.tx.outputs.length - 1 ? { ...o, valueSatoshis: o.valueSatoshis - 5_000n } : o,
    )
    // the 5,000 sats go to the person's change instead
    outputs[1] = { ...(outputs[1] as Output), valueSatoshis: (outputs[1] as Output).valueSatoshis + 5_000n }
    expect(checkSponsored(withOutputs(outputs), plan.sourceOutputs, ref(c))).toMatch(
      /more than the network fee/,
    )
  })

  it('a fee under 1 sat per byte, or far over', () => {
    const last = plan.tx.outputs.length - 1
    const low = plan.tx.outputs.map((o, i) =>
      i === last ? { ...o, valueSatoshis: o.valueSatoshis + 100n } : o,
    )
    expect(checkSponsored(withOutputs(low), plan.sourceOutputs, ref(c))).toMatch(/under 1 sat per byte/)
    const high = plan.tx.outputs.map((o, i) =>
      i === last ? { ...o, valueSatoshis: o.valueSatoshis - 900n } : o,
    )
    expect(checkSponsored(withOutputs(high), plan.sourceOutputs, ref(c))).toMatch(
      /more than this transaction needs/,
    )
  })

  it('a coin described with another value, or missing', () => {
    expect(
      checkSponsored(binToHex(encodeTransaction(plan.tx)), plan.sourceOutputs, { ...ref(c), value: 1n }),
    ).toMatch(/described wrongly/)
    // another outpoint at Hashi's address: a coin Hashi never offered for this swap
    expect(
      checkSponsored(binToHex(encodeTransaction(plan.tx)), plan.sourceOutputs, { ...ref(c), vout: 9 }),
    ).toMatch(/Only one of Hashi’s coins/)
  })
})

describe('gas on us: a Cauldron Router build', () => {
  // The fixture is a real Router buy: 11 pool inputs, then the buyer's coin (input 11), with the PUSD and the change
  // going to the all-zero-hash address. As the Router would with Hashi's coin in the funding: one more input, and
  // its whole value added to the change.
  const fixture = structuredClone(ROUTER_BUILD_FOR_CONTRACT_COIN) as unknown as RouterBuild
  const c = hashiCoin()
  const base = decode(fixture.unsigned_tx_hex)
  const changeLockingHex = binToHex(
    base.outputs.findLast((o) => !o.token)?.lockingBytecode ?? new Uint8Array(),
  )
  const withHashi: TransactionCommon = {
    ...base,
    inputs: [
      ...base.inputs,
      {
        outpointTransactionHash: hexToBin(c.txid),
        outpointIndex: c.vout,
        sequenceNumber: 0xffffffff,
        unlockingBytecode: new Uint8Array(),
      },
    ],
    outputs: base.outputs.map((o) =>
      !o.token && binToHex(o.lockingBytecode) === changeLockingHex
        ? { ...o, valueSatoshis: o.valueSatoshis + c.value }
        : o,
    ),
  }
  const build: RouterBuild = {
    ...fixture,
    unsigned_tx_hex: binToHex(encodeTransaction(withHashi)),
    // the buyer's coin is the person's, P2PKH
    source_outputs: [
      ...fixture.source_outputs.map((o, i) =>
        i === 11 ? { ...o, locking_script_hex: person.lockingHex } : o,
      ),
      { value: c.value.toString(), locking_script_hex: c.lockingHex },
    ],
    inputs_to_sign: [11, 12],
  }

  it('splits the change: the person keeps what the trade leaves, Hashi gets back its coin less the fee', () => {
    const before = routerSourceOutputs(build)
    const inBefore = sum(before.map((o) => o.valueSatoshis))
    const outBefore = sum(withHashi.outputs.map((o) => o.valueSatoshis))
    const routerFee = inBefore - outBefore
    const tx = sponsorRouterBuild(build, c, changeLockingHex)
    if (!tx) throw new Error('not sponsored')
    expect(tx.sponsorIndex).toBe(12)
    const rewritten = decode(tx.hex)
    // no output moved: pools keep theirs at their own index, Hashi's is appended
    expect(rewritten.outputs).toHaveLength(withHashi.outputs.length + 1)
    rewritten.outputs.slice(0, -1).forEach((o, i) => {
      const was = withHashi.outputs[i] as Output
      expect(binToHex(o.lockingBytecode)).toBe(binToHex(was.lockingBytecode))
    })
    const personChange = rewritten.outputs.find(
      (o) => !o.token && binToHex(o.lockingBytecode) === changeLockingHex,
    )
    // the person's change grows by exactly the miner fee the Router had taken from it
    const changeBefore =
      (withHashi.outputs.find((o) => !o.token && binToHex(o.lockingBytecode) === changeLockingHex)
        ?.valueSatoshis ?? 0n) - c.value
    expect(personChange?.valueSatoshis).toBe(changeBefore + routerFee)

    const check = checkSponsored(tx.hex, tx.sourceOutputs, ref(c))
    if (typeof check === 'string') throw new Error(check)
    expect(check.kind).toBe('cauldron')
    expect(check.cost).toBe(tx.cost)
    expect(check.cost).toBeLessThanOrEqual(check.fee + SPONSOR_EXTRA_SATS)

    const signed = signAll(rewritten, tx.sourceOutputs, 12, [11])
    // every pool's covenant and both signatures pass, with the outputs changed and Hashi's added
    expect(vm.verify({ sourceOutputs: tx.sourceOutputs, transaction: signed })).toBe(true)
  })

  it('appends Hashi’s coin when the Router left it out, and gives the person back the fee it took', () => {
    const plain: RouterBuild = {
      ...fixture,
      source_outputs: fixture.source_outputs.map((o, i) =>
        i === 11 ? { ...o, locking_script_hex: person.lockingHex } : o,
      ),
    }
    const outputs = routerSourceOutputs(plain)
    const routerFee = sum(outputs.map((o) => o.valueSatoshis)) - sum(base.outputs.map((o) => o.valueSatoshis))
    const tx = sponsorRouterBuild(plain, c, changeLockingHex)
    if (!tx) throw new Error('not sponsored')
    expect(tx.sponsorIndex).toBe(base.inputs.length)
    expect(tx.routerSourceOutputs).toHaveLength(base.inputs.length + 1)
    const rewritten = decode(tx.hex)
    const changeOf = (t: TransactionCommon) =>
      t.outputs.find((o) => !o.token && binToHex(o.lockingBytecode) === changeLockingHex)?.valueSatoshis ?? 0n
    expect(changeOf(rewritten)).toBe(changeOf(base) + routerFee)
    const check = checkSponsored(tx.hex, tx.sourceOutputs, ref(c))
    if (typeof check === 'string') throw new Error(check)
    expect(check.cost).toBe(check.fee)
    const signed = signAll(rewritten, tx.sourceOutputs, tx.sponsorIndex, [11])
    expect(vm.verify({ sourceOutputs: tx.sourceOutputs, transaction: signed })).toBe(true)
  })
})
