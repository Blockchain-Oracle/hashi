// A signed payment whose broadcast reply was lost is settled by sending that same transaction again, never a new one,
// and never after its quote ran out.
import {
  binToHex,
  cashAddressToLockingBytecode,
  encodeCashAddress,
  encodeTransaction,
} from '@bitauth/libauth'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CardRecord } from './record'

const net = vi.hoisted(() => ({
  known: new Set<string>(),
  accepts: true,
  down: false,
  sent: [] as string[],
}))
vi.mock('../../../web/lib/bch/electrum', () => ({
  rawTransaction: async (txid: string) => {
    if (net.down) throw new Error('connect ECONNREFUSED')
    if (!net.known.has(txid)) throw new Error('No such mempool or blockchain transaction')
    return '00'
  },
  broadcast: async (raw: string) => {
    net.sent.push(raw)
    if (!net.accepts) throw new Error('the transaction was rejected by network rules')
    return 'ignored'
  },
}))
vi.mock('../../../web/lib/providers/near', () => ({ submitNearDeposit: async () => {} }))

const { settleBroadcast } = await import('./bch-wallet')
const { hash256, hexToBin } = await import('@bitauth/libauth')

const address = (byte: number) => {
  const made = encodeCashAddress({
    prefix: 'bitcoincash',
    type: 'p2pkh',
    payload: new Uint8Array(20).fill(byte),
  })
  return typeof made === 'string' ? made : made.address
}
const WALLET = address(1)
const BRIDGE = address(2)
const lock = (a: string) => {
  const decoded = cashAddressToLockingBytecode(a)
  if (typeof decoded === 'string') throw new Error(decoded)
  return decoded.bytecode
}
/** A transaction paying `sats` to `to`. */
const tx = (to: string, sats: bigint) =>
  binToHex(
    encodeTransaction({
      version: 2,
      locktime: 0,
      inputs: [
        {
          outpointIndex: 0,
          outpointTransactionHash: new Uint8Array(32),
          sequenceNumber: 0,
          unlockingBytecode: new Uint8Array(),
        },
      ],
      outputs: [{ lockingBytecode: lock(to), valueSatoshis: sats }],
    }),
  )
const txid = (raw: string) => binToHex(hash256(hexToBin(raw)).reverse())

const swap = (patch: Partial<CardRecord>): CardRecord =>
  ({
    id: '00000000-0000-4000-8000-000000000000',
    direction: 'out',
    provider: 'thorchain',
    bchAsset: 'BCH',
    status: 'quoted',
    approvals: 0,
    events: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    depositAddress: BRIDGE,
    addresses: { bchPlain: WALLET },
    bridgeQuote: { expiry: Math.floor(Date.now() / 1000) + 600 },
    ...patch,
  }) as unknown as CardRecord

const log = () => {}

beforeEach(() => {
  net.known.clear()
  net.accepts = true
  net.down = false
  net.sent = []
})

describe('settleBroadcast', () => {
  it('leaves a swap with nothing broadcasting as it is', async () => {
    const record = swap({})
    expect(await settleBroadcast(record, log)).toBe(record)
  })

  it('records a deposit the network already has, without sending anything', async () => {
    const raw = tx(BRIDGE, 100_000n)
    net.known.add(txid(raw))
    const next = await settleBroadcast(swap({ broadcasting: { stage: 'deposit', raw, at: 0 } }), log)
    expect(next?.status).toBe('deposit-sent')
    expect(next?.bchTxid).toBe(txid(raw))
    expect(next?.broadcasting).toBeUndefined()
    expect(net.sent).toEqual([])
  })

  it('sends that same deposit again when the network lacks it', async () => {
    const raw = tx(BRIDGE, 100_000n)
    const next = await settleBroadcast(swap({ broadcasting: { stage: 'deposit', raw, at: 0 } }), log)
    expect(net.sent).toEqual([raw])
    expect(next?.bchTxid).toBe(txid(raw))
  })

  it('answers "unknown" when it can be neither found nor sent', async () => {
    net.accepts = false
    const raw = tx(BRIDGE, 100_000n)
    expect(
      await settleBroadcast(swap({ broadcasting: { stage: 'deposit', raw, at: 0 } }), log),
    ).toBeUndefined()
  })

  it('answers "unknown" while no server can be asked, even past the quote', async () => {
    net.down = true
    const raw = tx(BRIDGE, 100_000n)
    const expired = swap({
      broadcasting: { stage: 'deposit', raw, at: 0 },
      bridgeQuote: { expiry: Math.floor(Date.now() / 1000) - 1 },
    })
    expect(await settleBroadcast(expired, log)).toBeUndefined()
    expect(net.sent).toEqual([])
  })

  it('past the quote, drops a payment the network has never seen, without sending it', async () => {
    const raw = tx(BRIDGE, 100_000n)
    const expired = swap({
      broadcasting: { stage: 'deposit', raw, at: 0 },
      bridgeQuote: { expiry: Math.floor(Date.now() / 1000) - 1 },
    })
    const next = await settleBroadcast(expired, log)
    expect(net.sent).toEqual([])
    expect(next?.status).toBe('quoted')
    expect(next?.broadcasting).toBeUndefined()
  })

  it("after a sale, holds the bridge payment to the bridge's own deadline", async () => {
    const raw = tx(BRIDGE, 100_000n)
    const late = swap({
      bchAsset: 'MUSD',
      cauldronTxid: 'ab'.repeat(32),
      broadcasting: { stage: 'deposit', raw, at: 0 },
      bridgeQuote: { expiry: Math.floor(Date.now() / 1000) - 1 },
    } as Partial<CardRecord>)
    const next = await settleBroadcast(late, log)
    expect(net.sent).toEqual([])
    expect(next?.broadcasting).toBeUndefined()
  })

  it('records a sale with its proceeds, still waiting for the bridge payment', async () => {
    const raw = tx(WALLET, 50_300n)
    net.known.add(txid(raw))
    const next = await settleBroadcast(
      swap({ bchAsset: 'MUSD', broadcasting: { stage: 'sale', raw, at: 0 } } as Partial<CardRecord>),
      log,
    )
    expect(next?.status).toBe('quoted')
    expect(next?.cauldronTxid).toBe(txid(raw))
    expect(next?.bchSats).toBe('50000')
  })
})
