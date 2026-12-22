import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WalletSignError } from '@/lib/bch/ask-wallet'
import { ASKED_LOOK_MS, ASKED_MARGIN_MS, BITCOIN_ASKED_MS, TON_PAYMENT_LIFE_MS } from '@/lib/constants/limits'

vi.mock('@/lib/tron/node', () => ({ latestBlock: vi.fn(), broadcastTron: vi.fn(), tronFate: vi.fn() }))
vi.mock('@/lib/tron/transaction', async (real) => ({
  ...(await real<typeof import('@/lib/tron/transaction')>()),
  buildTronPayment: vi.fn(() => ({ txID: 'aa'.repeat(32), raw_data_hex: '00' })),
  signedTronHex: vi.fn(async () => 'signed'),
}))
vi.mock('@/lib/ton/api', () => ({ tonPaymentTo: vi.fn() }))
vi.mock('@/lib/bitcoin/api', () => ({
  bitcoinPaymentTo: vi.fn(),
  bitcoinKnows: vi.fn(),
  broadcastBitcoin: vi.fn(),
}))
vi.mock('@/lib/providers/near', async (real) => ({
  ...(await real<typeof import('@/lib/providers/near')>()),
  getNearStatus: vi.fn(),
  submitNearDeposit: vi.fn(async () => {}),
}))

import { bitcoinKnows, bitcoinPaymentTo, broadcastBitcoin } from '@/lib/bitcoin/api'
import { getNearStatus } from '@/lib/providers/near'
import { tonPaymentTo } from '@/lib/ton/api'
import { broadcastTron, latestBlock, tronFate } from '@/lib/tron/node'
import { cancellable } from './expiry'
import { landedIfPaid, payFromBitcoin, payFromTon, payFromTron, settleOutside } from './outside-pay'
import type { OutsideSend, SwapRecord } from './swap'

const NOW = Date.parse('2026-12-22T09:00:00Z')
const TXID = 'aa'.repeat(32)
const base: SwapRecord = {
  id: 'x',
  createdAt: NOW,
  updatedAt: NOW,
  provider: 'near',
  direction: 'in',
  stable: { chain: 'ton', symbol: 'USDT' },
  bchAsset: 'BCH',
  amountIn: '20000000',
  approvals: 0,
  addresses: { stableSide: 'owner', bchPlain: 'bitcoincash:q', bchToken: 'bitcoincash:z' },
  depositAddress: 'deposit',
  bridgeQuote: { quoteRequest: { deadline: new Date(NOW + 3_600_000).toISOString() } },
  status: 'quoted',
  events: [],
}
const onTron: SwapRecord = { ...base, stable: { chain: 'tron', symbol: 'USDT' } }
/** NEAR waits four hours for a Bitcoin deposit: the wallet still gets one to approve it. */
const onBitcoin: SwapRecord = {
  ...base,
  stable: { chain: 'bitcoin', symbol: 'BTC' },
  bridgeQuote: { quoteRequest: { deadline: new Date(NOW + 4 * 3_600_000).toISOString() } },
}
const log = () => {}
const nearSays = (status: string) => ({ status, swapDetails: { originChainTxHashes: [] } }) as never
const no = () => new WalletSignError('declined', 'You declined in Tonkeeper. Nothing was sent.')

/** What the browser has saved, in order. */
let saved: SwapRecord[]
const options = { checkpoint: async (r: SwapRecord) => void saved.push(r) }
const last = () => saved.at(-1) as SwapRecord

/** Lets timers run until the step ends. */
async function finish<T>(step: Promise<T>): Promise<T> {
  let over = false
  const mark = () => {
    over = true
  }
  step.then(mark, mark)
  while (!over) await vi.advanceTimersByTimeAsync(1_000)
  return step
}
const failure = (step: Promise<unknown>) =>
  finish(
    step.then(
      () => undefined,
      (e: Error) => e,
    ),
  ) as Promise<Error>

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  saved = []
  vi.mocked(getNearStatus).mockResolvedValue(nearSays('PENDING_DEPOSIT'))
  vi.mocked(tonPaymentTo).mockResolvedValue(undefined)
  vi.mocked(latestBlock).mockResolvedValue({ id: 'b', number: 1, at: NOW })
  vi.mocked(tronFate).mockResolvedValue('done')
})
afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})

describe('a TON wallet, which sends by itself', () => {
  const ton = (send: () => Promise<string | undefined>) => ({
    name: 'Tonkeeper',
    address: 'owner',
    send: vi.fn(send),
  })

  it('saves the swap before it asks, and is on its way once the address is paid', async () => {
    const side = ton(async () => {
      expect(last().sending?.outside).toEqual({
        kind: 'asked',
        until: NOW + TON_PAYMENT_LIFE_MS + ASKED_MARGIN_MS,
      })
      vi.mocked(tonPaymentTo).mockResolvedValue('beef')
      return undefined
    })
    const next = await finish(payFromTon(base, side, log, options))
    expect(next).toMatchObject({ status: 'deposit-sent', depositTx: 'beef', approvals: 1 })
    expect(next.sending).toBeUndefined()
  })

  it('takes the payment itself when the answer never comes', async () => {
    const side = ton(() => {
      vi.mocked(tonPaymentTo).mockResolvedValue('beef')
      return new Promise(() => {})
    })
    expect((await finish(payFromTon(base, side, log, options))).depositTx).toBe('beef')
  })

  it('goes back to unasked on a no, and looks at the address before it asks again', async () => {
    const refused = ton(() => Promise.reject(no()))
    expect((await failure(payFromTon(base, refused, log, options))).message).toContain('You declined')
    expect(last().sending).toBeUndefined()
    expect(last().askedAt).toBe(NOW)

    // OKX has said no to a payment it sent: it is found, and the wallet is not asked a second time.
    vi.mocked(tonPaymentTo).mockResolvedValue('beef')
    const again = ton(async () => undefined)
    expect((await finish(payFromTon(last(), again, log, options))).depositTx).toBe('beef')
    expect(again.send).not.toHaveBeenCalled()
    expect(Date.now()).toBeGreaterThanOrEqual(NOW + ASKED_LOOK_MS)
  })

  it('keeps the swap open when the answer is lost, and can be cancelled meanwhile', async () => {
    const side = ton(() => Promise.reject(new Error('bridge closed')))
    const error = await failure(payFromTon(base, side, log, options))
    expect(error.message).toContain("can't tell yet")
    expect(last().sending?.outside?.kind).toBe('asked')
    expect(cancellable(last())).toBe(true)
  })

  it('asks nobody when the address cannot be read after a no', async () => {
    vi.mocked(tonPaymentTo).mockRejectedValue(new Error('429'))
    const side = ton(async () => undefined)
    await failure(payFromTon({ ...base, askedAt: NOW - ASKED_LOOK_MS }, side, log, options))
    expect(side.send).not.toHaveBeenCalled()
  })

  it('refuses another account than the one in the review', async () => {
    const side = { ...ton(async () => undefined), address: 'someone else' }
    expect((await failure(payFromTon(base, side, log, options))).message).toContain('another account')
    expect(saved).toEqual([])
  })
})

describe('settling an asked payment later', () => {
  const asked = (until: number): SwapRecord => ({
    ...base,
    sending: {
      stage: 'deposit',
      raw: '',
      status: 'deposit-sent',
      note: 'sent',
      patch: { approvals: 1 },
      outside: { kind: 'asked', until },
    },
  })

  it('stays open until the request ran out, then lets go', async () => {
    expect((await failure(settleOutside(asked(NOW + 1), options, log))).message).toContain("can't tell yet")
    expect(saved).toEqual([])
    vi.setSystemTime(NOW + 10)
    const next = await settleOutside(asked(NOW + 1), options, log)
    expect(next.sending).toBeUndefined()
    expect(next.status).toBe('quoted')
  })

  it('is not paid because NEAR closed an address nobody paid', async () => {
    vi.mocked(getNearStatus).mockResolvedValue(nearSays('FAILED'))
    expect((await settleOutside(asked(NOW - 1), options, log)).status).toBe('quoted')
  })

  it('never lets go while the network cannot be read', async () => {
    vi.mocked(tonPaymentTo).mockRejectedValue(new Error('429'))
    expect((await failure(settleOutside(asked(NOW - 1), options, log))).message).toContain('cannot reach TON')
    expect(saved).toEqual([])
  })

  it('takes NEAR’s word when it already has the deposit', async () => {
    vi.mocked(getNearStatus).mockResolvedValue({
      status: 'PROCESSING',
      swapDetails: { originChainTxHashes: [{ hash: 'cafe' }] },
    } as never)
    expect(await settleOutside(asked(NOW - 1), options, log)).toMatchObject({
      status: 'deposit-sent',
      depositTx: 'cafe',
    })
  })
})

describe('a Tron wallet, which only signs', () => {
  const tron = { name: 'MetaMask', address: 'owner', sign: vi.fn(async () => 'signature') }

  it('saves the signed payment before it sends it', async () => {
    vi.mocked(broadcastTron).mockImplementation(async () => {
      expect(last().sending).toMatchObject({ raw: 'signed', outside: { kind: 'tron', txid: TXID } })
      return { state: 'sent' }
    })
    const next = await finish(payFromTron(onTron, coin, tron, log, options))
    expect(next).toMatchObject({ status: 'deposit-sent', depositTx: TXID })
  })

  it('sends nothing for a swap cancelled while the wallet was open', async () => {
    const step = payFromTron(onTron, coin, tron, log, { ...options, ended: () => true })
    expect((await failure(step)).message).toContain('cancelled')
    expect(broadcastTron).not.toHaveBeenCalled()
    expect(saved).toEqual([])
  })

  it('says the coins stayed when the payment failed on Tron', async () => {
    vi.mocked(broadcastTron).mockResolvedValue({ state: 'sent' })
    vi.mocked(tronFate).mockResolvedValue('failed')
    const error = await failure(payFromTron(onTron, coin, tron, log, options))
    expect(error.message).toContain('still in your wallet')
    expect(last().sending).toBeUndefined()
  })

  it('is not on its way until a block shows it: it can still fail there', async () => {
    vi.mocked(broadcastTron).mockResolvedValue({ state: 'sent' })
    vi.mocked(tronFate).mockResolvedValue('open')
    expect((await failure(payFromTron(onTron, coin, tron, log, options))).message).toContain("can't tell yet")
    expect(last().sending?.outside?.kind).toBe('tron')
    vi.mocked(tronFate).mockResolvedValue('failed')
    expect((await failure(settleOutside(last(), options, log))).message).toContain('still in your wallet')
    expect(last()).toMatchObject({ status: 'quoted' })
  })

  it('sends the very same payment again after a lost answer, and never a new one', async () => {
    vi.mocked(broadcastTron).mockResolvedValue({ state: 'unknown' })
    await failure(payFromTron(onTron, coin, tron, log, options))
    const lost = last()
    expect(lost.sending?.raw).toBe('signed')
    expect(cancellable(lost)).toBe(false)

    // A server has it now, but only a block can say the coins moved.
    vi.mocked(tronFate).mockResolvedValue('open')
    vi.mocked(broadcastTron).mockResolvedValue({ state: 'sent' })
    expect((await failure(settleOutside(lost, options, log))).message).toContain("can't tell yet")
    vi.mocked(tronFate).mockResolvedValue('done')
    expect(await settleOutside(lost, options, log)).toMatchObject({ status: 'deposit-sent', depositTx: TXID })
    expect(vi.mocked(broadcastTron).mock.lastCall).toEqual(['signed'])
    expect(tron.sign).toHaveBeenCalledTimes(1)
  })

  it('lets go only of a payment Tron can no longer take', async () => {
    const outside: OutsideSend = { kind: 'tron', txid: TXID, expires: NOW - 1 }
    const record: SwapRecord = {
      ...onTron,
      sending: { stage: 'deposit', raw: 'signed', status: 'deposit-sent', note: '', patch: {}, outside },
    }
    vi.mocked(tronFate).mockResolvedValue('never')
    expect((await settleOutside(record, options, log)).sending).toBeUndefined()
    vi.mocked(tronFate).mockRejectedValue(new Error('offline'))
    expect((await failure(settleOutside(record, options, log))).message).toContain('cannot reach Tron')
  })
})

describe('a Bitcoin wallet that sends by itself', () => {
  it('finds a payment approved long after Hashi stopped waiting, and never asks for a second', async () => {
    const silent = { name: 'UniSat', address: 'owner', send: vi.fn(() => new Promise<string>(() => {})) }
    await failure(payFromBitcoin(onBitcoin, silent, log, options))
    expect(Date.now()).toBeGreaterThan(NOW + BITCOIN_ASKED_MS)
    const open = await settleOutside(last(), options, log)
    expect(open).toMatchObject({ status: 'quoted', askedAt: expect.any(Number) })
    expect(open.sending).toBeUndefined()

    // The window was still there, and the person approves it now.
    vi.mocked(bitcoinPaymentTo).mockResolvedValue('late')
    const again = { ...silent, send: vi.fn(async () => 'second') }
    expect(await finish(payFromBitcoin(open, again, log, options))).toMatchObject({
      status: 'deposit-sent',
      depositTx: 'late',
      approvals: 1,
    })
    expect(again.send).not.toHaveBeenCalled()
    // The same for one that was cancelled meanwhile: it comes back.
    const cancelled: SwapRecord = { ...open, status: 'expired' }
    expect(await landedIfPaid(cancelled, log)).toMatchObject({ status: 'deposit-sent', depositTx: 'late' })
  })

  it('saves nothing when the wallet is on another network: it was never asked, so the next try does not wait', async () => {
    const wrong = {
      name: 'UniSat',
      address: 'owner',
      ready: () => Promise.reject(new WalletSignError('refused', 'UniSat is on another network.')),
      send: vi.fn(),
    }
    expect((await failure(payFromBitcoin(onBitcoin, wrong, log, options))).message).toContain('network')
    expect(saved).toEqual([])
    expect(wrong.send).not.toHaveBeenCalled()
  })

  it('looks at no address for a swap no wallet was ever asked to pay', async () => {
    expect(await landedIfPaid(onBitcoin, log)).toBeUndefined()
    expect(bitcoinPaymentTo).not.toHaveBeenCalled()
  })
})

describe('a Bitcoin wallet that only signs', () => {
  const bitcoin = {
    name: 'Phantom',
    address: 'owner',
    signPayment: vi.fn(async () => ({ hex: 'raw', txid: TXID })),
  }

  it('finds or repeats its payment, and lets go once a coin of it was spent elsewhere', async () => {
    vi.mocked(broadcastBitcoin).mockResolvedValue({ state: 'unknown' })
    await failure(payFromBitcoin(onBitcoin, bitcoin, log, options))
    const lost = last()
    expect(lost.sending).toMatchObject({ raw: 'raw', outside: { kind: 'bitcoin', txid: TXID } })
    vi.mocked(bitcoinKnows).mockResolvedValue(true)
    expect((await settleOutside(lost, options, log)).depositTx).toBe(TXID)
    vi.mocked(bitcoinKnows).mockResolvedValue(false)
    vi.mocked(broadcastBitcoin).mockResolvedValue({ state: 'spent', reason: 'missing inputs' })
    expect(await settleOutside(lost, options, log)).toMatchObject({ status: 'quoted', approvals: 0 })

    // Never seen on Bitcoin, and its hour is over: it is dropped here, and not sent into a refund.
    vi.setSystemTime(NOW + 3_600_001)
    vi.mocked(broadcastBitcoin).mockClear()
    expect((await settleOutside(lost, options, log)).sending).toBeUndefined()
    expect(broadcastBitcoin).not.toHaveBeenCalled()
  })
})

const coin = {
  chain: 'tron',
  symbol: 'USDT',
  address: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
  decimals: 6,
} as Parameters<typeof payFromTron>[1]
