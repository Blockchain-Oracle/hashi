import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProviderError } from '@/lib/http'
import type { NearQuoteInput } from '@/lib/providers/near'
import { type BchSide, mayResend, PriceMovedError, sendDeposit, startSwap } from './runner'
import type { SwapRecord } from './swap'

/**
 * Cash-outs held to a fresh price. On 2026-12-31 a 5.2 PUSD → USDT swap was quoted at 15:10, approved at 15:25 while BCH
 * fell, and waited at NEAR until its refund at 19:10: the least it could pay was already out of reach when it arrived.
 */

const world = vi.hoisted(() => ({
  /** USDT base units NEAR expects to pay for each sat. */
  price: 1_857_000_000_000,
  /** Sats Cauldron pays for the whole sale now, after fees. */
  sale: 2_775_879n,
  quotes: [] as { dry: boolean; swapType: string; slippageBps: number; life: number; address: string }[],
  /** Runs while the wallet is open. */
  inWallet: () => {},
  signed: 0,
  broadcasts: 0,
  quotesFail: undefined as Error | undefined,
}))

vi.mock('@/lib/bch/address', () => ({ normalizeBchAddress: (a: string) => a }))
vi.mock('@/lib/bch/cauldron-trade', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/bch/cauldron-trade')>()),
  prepareTokenSell: vi.fn(async () => ({
    build: { route: { pools: 2 } },
    owners: [],
    hashiPays: 800n,
  })),
  satsPaidTo: () => world.sale,
}))
vi.mock('@/lib/bch/sign', () => ({
  signRouterBuild: vi.fn(async () => {
    world.signed++
    world.inWallet()
    return '0200'
  }),
}))
vi.mock('@/lib/bch/tx', () => ({
  preparePayment: vi.fn(async () => ({ feeSats: 200n })),
  signPlanned: vi.fn(async () => {
    world.signed++
    world.inWallet()
    return '0200'
  }),
}))
vi.mock('@/lib/bch/electrum', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/bch/electrum')>()),
  broadcast: vi.fn(async () => {
    world.broadcasts++
    return 'a86f'
  }),
}))
vi.mock('@/lib/providers/cauldron', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/providers/cauldron')>()),
  getRouter: () => ({ quote: async () => ({ output_amount: world.sale.toString(), pools: 2 }) }),
}))
vi.mock('./cauldron-fees', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./cauldron-fees')>()),
  proceedsFromSell: (sats: bigint) => sats,
}))
vi.mock('@/lib/providers/near', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/providers/near')>()),
  submitNearDeposit: vi.fn(async () => ({})),
  getNearQuote: vi.fn(async (input: NearQuoteInput) => {
    if (world.quotesFail) throw world.quotesFail
    const address = `deposit-${world.quotes.length}`
    world.quotes.push({
      dry: input.dry,
      swapType: input.swapType,
      slippageBps: input.slippageBps,
      life: input.deadline.getTime() - Date.now(),
      address,
    })
    const out = input.amount * BigInt(world.price)
    const keep = BigInt(10_000 - input.slippageBps)
    return {
      quoteRequest: { swapType: input.swapType, deadline: input.deadline.toISOString() },
      quote: {
        ...(input.dry ? {} : { depositAddress: address }),
        amountIn: input.amount.toString(),
        minAmountIn: ((input.amount * keep) / 10_000n).toString(),
        amountOut: out.toString(),
        minAmountOut: ((out * keep) / 10_000n).toString(),
        deadline: new Date(input.deadline.getTime() + 3 * 86_400_000).toISOString(),
      },
    }
  }),
}))

const MINUTE = 60_000
const START = Date.parse('2026-12-31T15:10:32Z')
const bch = {
  manager: {},
  coins: async () => [],
  receive: { plain: 'bitcoincash:qme', token: 'bitcoincash:zme' },
} as unknown as BchSide
const quiet = () => {}
const real = () => world.quotes.filter((q) => !q.dry)

/** What the review promised: 3% for the wait, and 1% for the moment before the quote. */
const promised = () => (world.sale * BigInt(world.price) * 97n * 99n) / 10_000n

function start(bchAsset: 'PUSD' | 'BCH' = 'PUSD', slippageBps = 300): Promise<SwapRecord> {
  const amount = bchAsset === 'BCH' ? world.sale : 520n
  return startSwap(
    {
      provider: 'near',
      pair: {
        direction: 'out',
        bchAsset,
        coin: {
          chain: 'bsc',
          symbol: 'USDT',
          decimals: 18,
          nearAssetId: 'nep141:bsc-usdt',
        } as never,
      },
      amount,
      slippageBps,
      addresses: { stableSide: '0x1', bchPlain: 'bitcoincash:qme', bchToken: 'bitcoincash:zme' },
      oneApproval: true,
      quoted: {
        amountOut: (world.sale * BigInt(world.price)).toString(),
        minAmountOut: promised().toString(),
        etaSeconds: 1310,
      },
    },
    quiet,
  )
}

/** BCH moves by this many hundredths of a percent. */
const move = (bps: number) => {
  world.price = Math.round((world.price * (10_000 + bps)) / 10_000)
}
const wait = (minutes: number) => vi.setSystemTime(Date.now() + minutes * MINUTE)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(START)
  Object.assign(world, {
    price: 1_857_000_000_000,
    sale: 2_775_879n,
    quotes: [],
    inWallet: () => {},
    signed: 0,
    broadcasts: 0,
    quotesFail: undefined,
  })
})

describe('a cash-out through NEAR', () => {
  it('asks NEAR for 3% of room and a refund after two hours', async () => {
    await start()
    expect(real()).toMatchObject([{ swapType: 'FLEX_INPUT', slippageBps: 300, life: 120 * MINUTE }])
  })

  it('approved right away, goes out at its own quote', async () => {
    const sent = await sendDeposit(await start(), { bch }, quiet)
    expect(sent.status).toBe('deposit-sent')
    expect(sent.depositAddress).toBe('deposit-0')
    expect(world.quotes).toHaveLength(1)
  })

  it('approved later, takes a new price and a new two hours first, and saves them before the wallet opens', async () => {
    const record = await start()
    wait(15)
    move(20)
    const saved: SwapRecord[] = []
    world.inWallet = () => expect(saved.at(-1)?.depositAddress).toBe('deposit-1')
    const sent = await sendDeposit(record, { bch }, quiet, { checkpoint: async (r) => void saved.push(r) })
    expect(sent.depositAddress).toBe('deposit-1')
    expect(real()[1]).toMatchObject({ swapType: 'FLEX_INPUT', life: 120 * MINUTE })
    expect(BigInt(sent.quoted?.amountOut ?? 0)).toBeGreaterThan(BigInt(record.quoted?.amountOut ?? 0))
    // The least it was promised never moves by itself.
    expect(sent.quoted?.minAmountOut).toBe(record.quoted?.minAmountOut)
  })

  it('never opens the wallet at a price under what was accepted, and goes on once the person agrees', async () => {
    const record = await start()
    wait(15)
    move(-170)
    const error = await sendDeposit(record, { bch }, quiet).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(PriceMovedError)
    expect(world.signed).toBe(0)
    const { stage, floor, message } = error as PriceMovedError
    expect(message).toContain('Nothing was sent.')
    const sent = await sendDeposit(record, { bch }, quiet, { accept: { stage, floor } })
    expect(sent.status).toBe('deposit-sent')
    expect(BigInt(sent.quoted?.minAmountOut ?? 0)).toBeLessThan(promised() * 2n)
    expect(BigInt(sent.quoted?.minAmountOut ?? 0)).toBeLessThan(BigInt(record.quoted?.minAmountOut ?? 0))
  })

  it('left open in the wallet while the price falls: signed, but not sent', async () => {
    const record = await start()
    world.inWallet = () => {
      wait(15)
      move(-170)
    }
    const error = await sendDeposit(record, { bch }, quiet).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(PriceMovedError)
    expect(world.signed).toBe(1)
    expect(world.broadcasts).toBe(0)
    world.inWallet = () => {}
    const { stage, floor } = error as PriceMovedError
    const sent = await sendDeposit(record, { bch }, quiet, { accept: { stage, floor } })
    expect(sent.status).toBe('deposit-sent')
    expect(world.broadcasts).toBe(1)
  })

  it('left open in the wallet with the price about where it was: sent', async () => {
    const record = await start()
    world.inWallet = () => {
      wait(15)
      move(-100)
    }
    expect((await sendDeposit(record, { bch }, quiet)).status).toBe('deposit-sent')
  })

  it('sends when the price cannot be read again, rather than hold a good approval back', async () => {
    const record = await start()
    world.inWallet = () => {
      wait(5)
      world.quotesFail = new Error('fetch failed')
    }
    expect((await sendDeposit(record, { bch }, quiet)).status).toBe('deposit-sent')
  })

  it('does not send into a bridge that answers that it cannot take the swap; a busy one is no answer', async () => {
    const record = await start()
    world.inWallet = () => {
      wait(5)
      world.quotesFail = new ProviderError('NEAR Intents', 'No liquidity available', 400)
    }
    await expect(sendDeposit(record, { bch }, quiet)).rejects.toThrow("can't take this swap right now")
    expect(world.broadcasts).toBe(0)
    world.quotesFail = undefined
    const again = await start()
    world.inWallet = () => {
      wait(5)
      world.quotesFail = new ProviderError('NEAR Intents', 'Too many quote requests', 429)
    }
    expect((await sendDeposit(again, { bch }, quiet)).status).toBe('deposit-sent')
  })

  it('shows the least that Continue accepts, keeps it, and does not ask again for a hair less', async () => {
    const record = await start()
    wait(15)
    move(-170)
    const { stage, floor, message } = (await sendDeposit(record, { bch }, quiet).catch(
      (e: unknown) => e,
    )) as PriceMovedError
    expect(message).toContain(`at least ${Math.floor(Number(floor) / 1e14) / 1e4} USDT`)
    let saved = record
    world.inWallet = () => {
      throw new Error('User rejected')
    }
    const checkpoint = async (r: SwapRecord) => {
      saved = r
    }
    await expect(
      sendDeposit(record, { bch }, quiet, { accept: { stage, floor }, checkpoint }),
    ).rejects.toThrow('rejected')
    expect(saved.quoted?.minAmountOut).toBe(floor.toString())
    world.inWallet = () => {}
    wait(2)
    move(-2)
    expect((await sendDeposit(saved, { bch }, quiet)).status).toBe('deposit-sent')
  })

  it('sends a payment whose answer was lost again only in time and at a price that still leaves room', async () => {
    const record = await start()
    expect(await mayResend(record, quiet)).toBe(true)
    wait(10)
    expect(await mayResend(record, quiet)).toBe(true)
    move(-170)
    expect(await mayResend(record, quiet)).toBe(false)
    move(200)
    wait(21)
    expect(await mayResend(record, quiet)).toBe(false)
  })

  it('signed with too little of the two hours left for the blocks: not sent, and still open to approve', async () => {
    const record = await start()
    world.inWallet = () => wait(31)
    await expect(sendDeposit(record, { bch }, quiet)).rejects.toThrow('approve again at the price now')
    expect(world.broadcasts).toBe(0)
    world.inWallet = () => {}
    expect((await sendDeposit(record, { bch }, quiet)).status).toBe('deposit-sent')
  })

  it('a sale that pays less than its quote is quoted again, not taken out of the room for the wait', async () => {
    const record = await start()
    // Two percent fewer sats: NEAR would take it (its own minimum is 3% under), and leave 1% for the wait.
    world.sale = (world.sale * 98n) / 100n
    const error = await sendDeposit(record, { bch }, quiet).catch((e: unknown) => e)
    expect(real()).toHaveLength(2)
    expect(error).toBeInstanceOf(PriceMovedError)
    expect(world.signed).toBe(0)
  })

  it('plain BCH is held to a fresh price too', async () => {
    const record = await start('BCH')
    expect(real()).toMatchObject([{ swapType: 'EXACT_INPUT', slippageBps: 300, life: 120 * MINUTE }])
    wait(15)
    const sent = await sendDeposit(record, { bch }, quiet)
    expect(sent.depositAddress).toBe('deposit-1')
    world.inWallet = () => {
      wait(15)
      move(-200)
    }
    await expect(sendDeposit(record, { bch }, quiet)).rejects.toBeInstanceOf(PriceMovedError)
  })
})
