import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Utxo } from '@/lib/bch/electrum'
import { NEAR_STATUS_PENDING } from '@/lib/providers/near-status.fixture'
import { coinKey, findPayout } from './payout'
import { checkBridge } from './runner'
import type { SwapRecord } from './swap'

// A real evening (23 Nov 2026): 60 USDC from Solana into BCH, to an address that already holds earlier payouts of
// 0.0995, 0.1995 and 0.3007 BCH. NEAR's payout sat in the mempool while its status said PROCESSING.
const chain = vi.hoisted(() => ({ coins: [] as Utxo[], down: false }))
vi.mock('@/lib/bch/electrum', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/bch/electrum')>()),
  listUnspent: vi.fn(async () => {
    if (chain.down) throw new Error('electrum down')
    return chain.coins
  }),
}))
const near = vi.hoisted(() => ({ status: undefined as unknown, fails: false }))
vi.mock('@/lib/providers/near', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/providers/near')>()),
  getNearStatus: vi.fn(async () => {
    if (near.fails) throw new TypeError('Failed to fetch')
    return near.status
  }),
}))

const coin = (txid: string, sats: number, height = 0): Utxo => ({
  txid,
  vout: 0,
  value: BigInt(sats),
  height,
})
const EARLIER = [
  coin('ec8d', 9_946_853, 978_688),
  coin('dfac', 19_953_452, 978_689),
  coin('6bdf', 30_073_702, 978_690),
]
const PAYOUT = coin('906d', 30_065_725)

const record: SwapRecord = {
  id: 'sol-60',
  createdAt: 1_000_000,
  updatedAt: 1_000_000,
  provider: 'near',
  direction: 'in',
  stable: { chain: 'solana', symbol: 'USDC' },
  bchAsset: 'BCH',
  amountIn: '60000000',
  approvals: 1,
  addresses: {
    bchPlain: 'bitcoincash:qpjxtaus4uw69j3jzuvkyeghdscmgtef9qphg9vg8p',
    bchToken: 'bitcoincash:zpjxtaus4uw69j3jzuvkyeghdscmgtef9qxammzwcj',
  },
  depositAddress: '3BdxNYuSfyiS57Xf7YXDEBy2YHSus62JQqJYc5FZ4vBw',
  quoted: { amountOut: '30090000', minAmountOut: '29790000', etaSeconds: 137 },
  status: 'deposit-sent',
  events: [],
}

function nearSays(status: string) {
  near.status = {
    ...NEAR_STATUS_PENDING,
    status,
    statusText: status,
    swapDetails: { ...NEAR_STATUS_PENDING.swapDetails, depositedAmount: '60000000' },
  }
}

beforeEach(() => {
  chain.coins = [...EARLIER]
  chain.down = false
  near.fails = false
  nearSays('PROCESSING')
})

describe('the BCH payout, read from the chain', () => {
  it('takes a snapshot on the first check and ignores the earlier payout of the same size', async () => {
    const first = await checkBridge(record, () => {})
    expect(first.bchBefore).toEqual(EARLIER.map(coinKey))
    expect(first.status).toBe('bridging')
    expect(await checkBridge(first, () => {})).toBe(first)
  })

  it('completes the swap while NEAR still says PROCESSING, once the payout is in the mempool', async () => {
    const watching = await checkBridge(record, () => {})
    chain.coins = [...EARLIER, PAYOUT]
    const done = await checkBridge(watching, () => {})
    expect(done.status).toBe('completed')
    expect(done.bchTxid).toBe('906d')
    expect(done.receivedAmount).toBe('30065725')
  })

  it('completes it even when NEAR cannot be reached', async () => {
    const watching = await checkBridge(record, () => {})
    chain.coins = [...EARLIER, PAYOUT]
    near.fails = true
    expect((await checkBridge(watching, () => {})).status).toBe('completed')
  })

  it('keeps waiting on NEAR when the chain cannot be read', async () => {
    chain.down = true
    const next = await checkBridge(record, () => {})
    expect(next.bchBefore).toBeUndefined()
    expect(next.status).toBe('bridging')
  })

  it('leaves a crowded address (an exchange’s) to NEAR: the right-sized payment there can be anyone’s', async () => {
    const exchange = { ...record, addresses: { ...record.addresses, bchPlain: 'bitcoincash:qqexchange' } }
    chain.coins = Array.from({ length: 250 }, (_, i) => coin(`c${i}`, 1_000 + i))
    const watching = await checkBridge(exchange, () => {})
    expect(watching.bchBefore).toBeUndefined()
    chain.coins = [...chain.coins, PAYOUT]
    expect((await checkBridge(watching, () => {})).status).toBe('bridging')
  })

  it('never takes a payment of another size, or a coin before NEAR saw the deposit', () => {
    const watching = { ...record, bchBefore: EARLIER.map(coinKey) }
    expect(findPayout(watching, [...EARLIER, coin('dust', 5_000)])).toBeUndefined()
    expect(findPayout(watching, [...EARLIER, coin('big', 60_000_000)])).toBeUndefined()
    expect(findPayout({ ...watching, status: 'quoted' }, [...EARLIER, PAYOUT])).toBeUndefined()
  })

  it('follows the amount really deposited (an exchange keeps its withdrawal fee)', () => {
    const watching = { ...record, selfSend: true, bchBefore: [] }
    // 50 USDC arrived instead of 60: the payout is about 0.2507 BCH, outside the band around 60 USDC's.
    const short = coin('short', 25_070_000)
    expect(findPayout(watching, [short])).toBeUndefined()
    expect(findPayout(watching, [short], '50000000')?.txid).toBe('short')
  })
})
