import { beforeEach, describe, expect, it, vi } from 'vitest'
import { minerFeeSats, spendableForBuy } from '@/lib/engine/cauldron-fees'
import { prepareBchBuy } from './cauldron-trade'
import type { WalletAddress, WalletUtxo } from './wallet'

/**
 * A BCH → PUSD buy spends the amount to the last sat, and the miner fee is an estimate: live on 28 Nov, 3,000,000 sats
 * in 20 coins over 7 pools came up 7 sats short ("inputs … cannot cover outputs … + miner fee 4470"). The buy then
 * sells what the pools took less what was missing, once.
 */

const router = vi.hoisted(() => ({
  /** What each build is asked to sell, in order. */
  builds: [] as bigint[],
  /** How each build answers: undefined builds, a string is the Router's refusal. */
  answers: [] as (string | undefined)[],
  pools: 7,
  /** The pools take whole token units, so they take a little less than offered. */
  took: (amount: bigint) => amount - 46n,
}))

vi.mock('@/lib/providers/cauldron', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/providers/cauldron')>()
  return {
    ...real,
    getRouter: () => ({
      quote: vi.fn(async ({ amount }: { amount: bigint }) => ({
        pools: router.pools,
        input_amount: router.took(amount).toString(),
        output_amount: '1000',
      })),
      build: vi.fn(async ({ amount }: { amount: bigint }) => {
        router.builds.push(amount)
        const answer = router.answers.shift()
        if (answer)
          throw new real.RouterError(answer.split(':')[0] as string, answer.split(': ')[1] as string)
        return { unsigned_tx_hex: '', source_outputs: [], inputs_to_sign: [] }
      }),
    }),
  }
})

const ADDRESS: WalletAddress = {
  path: 'receive',
  index: 0,
  plain: 'bitcoincash:qpk3zrsl6nlxm9mr8au8fenn932sjw0m8y4pnsakyk',
  token: 'bitcoincash:zpk3zrsl6nlxm9mr8au8fenn932sjw0m8yjtqwnsm9',
  lockingHex: '76a9146d110e1fd4fe6d97633f7874e6732c550939fb3988ac',
}
const coins: WalletUtxo[] = Array.from({ length: 20 }, (_, vout) => ({
  txid: 'ab'.repeat(32),
  vout,
  value: 150_000n,
  height: 1,
  address: ADDRESS,
}))
const SHORT = 'insufficient_funds: inputs 41562026780 sats cannot cover outputs 41562022317 + miner fee 4470'
const buy = () => prepareBchBuy({ asset: 'PUSD', amountSats: 3_000_000n, coins, receive: ADDRESS })

beforeEach(() => {
  router.builds = []
  router.answers = []
})

describe('a BCH buy from a wallet with many coins', () => {
  it('leaves room for every coin it spends', async () => {
    await buy()
    expect(router.builds).toEqual([spendableForBuy(3_000_000n, 7, 20)])
    expect(spendableForBuy(3_000_000n, 7, 20)).toBeLessThan(3_000_000n - minerFeeSats(7, 20) - 1_000n + 1n)
  })

  it('is built once more, for what the pools took less what was missing, when it comes up short', async () => {
    router.answers = [SHORT]
    await buy()
    const first = spendableForBuy(3_000_000n, 7, 20)
    expect(router.builds).toEqual([first, first - 46n - 7n - 1n])
  })

  it('tries only once more, and passes on any other refusal as it is', async () => {
    router.answers = [SHORT, SHORT]
    await expect(buy()).rejects.toThrow('cannot cover outputs')
    expect(router.builds).toHaveLength(2)
    router.builds = []
    router.answers = ['slippage: user receives 5, below min_output 9']
    await expect(buy()).rejects.toThrow('below min_output')
    expect(router.builds).toHaveLength(1)
  })
})
