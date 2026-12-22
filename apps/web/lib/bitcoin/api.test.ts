import { afterEach, describe, expect, it, vi } from 'vitest'
import { bitcoinKnows, broadcastBitcoin, getBitcoinFeeRate } from './api'

type Reply = { status: number; body: string } | 'lost'
const GONE: Reply = {
  status: 400,
  body: 'sendrawtransaction RPC error: {"code":-25,"message":"bad-txns-inputs-missingorspent"}',
}

/** What each of the two servers answers, in the order they are asked. */
function servers(...replies: Reply[]) {
  const left = [...replies]
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      const reply = left.shift() ?? 'lost'
      if (reply === 'lost') throw new TypeError('Failed to fetch')
      return new Response(reply.body, { status: reply.status })
    }),
  )
}
afterEach(() => vi.unstubAllGlobals())

describe('sending a signed Bitcoin payment', () => {
  it('is unsure when one server went silent, whatever the other says: the silent one may have taken it', async () => {
    servers('lost', GONE)
    expect(await broadcastBitcoin('00')).toEqual({ state: 'unknown' })
    servers(GONE, 'lost')
    expect(await broadcastBitcoin('00')).toEqual({ state: 'unknown' })
  })

  it('is sent when any server takes it, or already had it', async () => {
    servers(GONE, { status: 200, body: 'aa' })
    expect(await broadcastBitcoin('00')).toEqual({ state: 'sent' })
    servers({ status: 400, body: '{"message":"txn-already-in-mempool"}' })
    expect(await broadcastBitcoin('00')).toEqual({ state: 'sent' })
  })

  it('is dead only when every server says its coin is gone', async () => {
    servers(GONE, GONE)
    expect(await broadcastBitcoin('00')).toEqual({ state: 'spent', reason: 'bad-txns-inputs-missingorspent' })
  })
})

describe('looking for a Bitcoin transaction', () => {
  const missing: Reply = { status: 404, body: 'Transaction not found' }

  it('is missing only when every server says so', async () => {
    servers(missing, missing)
    expect(await bitcoinKnows('aa')).toBe(false)
    servers('lost', missing)
    await expect(bitcoinKnows('aa')).rejects.toThrow()
    servers(missing, { status: 200, body: '{"txid":"aa"}' })
    expect(await bitcoinKnows('aa')).toBe(true)
  })
})

describe('the Bitcoin fee rate', () => {
  it('does not believe a server that names a wild one', async () => {
    servers({ status: 200, body: '{"fastestFee":12}' })
    expect(await getBitcoinFeeRate()).toBe(12)
    servers({ status: 200, body: '{"fastestFee":90000}' })
    await expect(getBitcoinFeeRate()).rejects.toThrow('far too high')
  })
})
