import { binToHex, decodeTransaction, hexToBin, lockingBytecodeToCashAddress } from '@bitauth/libauth'
import { BCH_ASSETS } from '@/lib/constants/assets'
import { BCH_ADDRESS_PREFIX } from '@/lib/constants/chains'
import { bchForTokenSwap, routerFeeTokens, spendableForBuy } from '@/lib/engine/cauldron-fees'
import {
  getRouter,
  offeredBelowFloor,
  type RouterBuild,
  routerAsset,
  shortOfFunds,
} from '@/lib/providers/cauldron'
import { pickBchCoins, pickTokenCoins } from './funding'
import { sponsorFunding, sponsorRouterBuild } from './sponsor/build'
import { reserveSponsorCoin, type SponsorCoin, sponsorSign } from './sponsor/client'
import { lockingBytecode } from './tx'
import { outpointKey, type WalletAddress, type WalletUtxo } from './wallet'

/**
 * Cauldron trades funded by the connected wallet's coins, built by the Router. Each returns the build plus the
 * owner of every funding coin, which the WizardConnect sign request needs. With gas on us, Hashi's fee coin is one
 * more funding coin and Hashi has already signed it: the build's `inputs_to_sign` are then the wallet's alone.
 */

export interface PreparedTrade {
  build: RouterBuild
  owners: Map<string, WalletAddress>
  /** Gas on us: what Hashi's fee coin pays for this trade (its network fee), when Hashi pays it. */
  hashiPays?: bigint
}

/** What Hashi's coin must hold for any Router trade: the miner fee of ~100 pools and the person's token outputs. */
export const ROUTER_SPONSOR_MIN_SATS = 25_000n

function owners(coins: WalletUtxo[]) {
  return new Map(coins.map((c) => [outpointKey(c.txid, c.vout), c.address]))
}

function funding(coins: WalletUtxo[], coin?: SponsorCoin) {
  return [
    ...coins.map((c) => ({
      txid: c.txid,
      vout: c.vout,
      value: c.value,
      scriptHex: c.address.lockingHex,
      ...(c.token ? { token: c.token } : {}),
    })),
    ...(coin ? [sponsorFunding(coin)] : []),
  ]
}

/**
 * Builds with Hashi's fee coin when Hashi can pay (`build` gets the coin to add to its funding), has Hashi sign its
 * input, and returns a build whose `inputs_to_sign` are the wallet's alone. Anything that stops that (no coin, a
 * build with no change output, Hashi's server refusing) builds the trade the old way, `build(undefined)`. The
 * Router's refusal on price is the same either way, so it is passed on.
 */
async function sponsored(
  changeAddress: string,
  build: (coin: SponsorCoin | undefined) => Promise<RouterBuild>,
): Promise<{ build: RouterBuild; hashiPays?: bigint }> {
  const coin = await reserveSponsorCoin(ROUTER_SPONSOR_MIN_SATS)
  if (coin) {
    try {
      const built = await build(coin)
      const tx = sponsorRouterBuild(built, coin, binToHex(lockingBytecode(changeAddress)))
      const signed = tx ? await sponsorSign(coin, tx.hex, tx.sourceOutputs) : undefined
      if (tx && signed) {
        return {
          build: {
            ...built,
            unsigned_tx_hex: signed,
            source_outputs: tx.routerSourceOutputs,
            inputs_to_sign: built.inputs_to_sign.filter((i) => i !== tx.sponsorIndex),
          },
          hashiPays: tx.cost,
        }
      }
    } catch (error) {
      if (offeredBelowFloor(error) !== undefined) throw error
    }
  }
  return { build: await build(undefined) }
}

const withHashi = (hashiPays: bigint | undefined) => (hashiPays === undefined ? {} : { hashiPays })

/**
 * Buys PUSD or MUSD with all of `coins` but what the fees need: the Router fee, the miner fee (none when Hashi pays
 * it) and the token output's 1,000 sats. Priced twice, since the pool count sets the miner fee. Both the miner fee
 * per pool and the pools' whole token units can leave a build that spends to the last sat a little short (live, 28
 * Nov: 7 sats over 7 pools, 2,871 over 26); then it is built once more, selling what the pools took less what was
 * missing. `minOutput`: the Router refuses to build below it.
 */
async function buyWith(params: {
  asset: 'PUSD' | 'MUSD'
  coins: WalletUtxo[]
  availableSats: bigint
  receive: WalletAddress
  minOutput?: bigint | undefined
}): Promise<PreparedTrade> {
  const router = getRouter()
  const category = routerAsset(params.asset)
  const inputs = params.coins.length
  const probe = spendableForBuy(params.availableSats, 1, inputs, true)
  if (probe <= 0n) throw new Error('Too little BCH to cover the Cauldron fees')
  const { pools } = await router.quote({ sell: 'bch', buy: category, amount: probe, side: 'sell' })
  const result = await sponsored(params.receive.plain, async (coin) => {
    const spend = spendableForBuy(params.availableSats, pools, inputs, coin !== undefined)
    if (spend <= 0n) throw new Error('Too little BCH to cover the Cauldron fees')
    const build = (amount: bigint) =>
      router.build({
        sell: 'bch',
        buy: category,
        amount,
        side: 'sell',
        funding: funding(params.coins, coin),
        receiveAddress: params.receive.token,
        changeAddress: params.receive.plain,
        ...(params.minOutput === undefined ? {} : { minOutput: params.minOutput }),
      })
    try {
      return await build(spend)
    } catch (error) {
      const missing = shortOfFunds(error)
      if (missing === undefined) throw error
      const priced = await router.quote({ sell: 'bch', buy: category, amount: spend, side: 'sell' })
      const less = BigInt(priced.input_amount ?? spend.toString()) - missing - 1n
      if (less <= 0n) throw error
      return build(less)
    }
  })
  return { build: result.build, owners: owners(params.coins), ...withHashi(result.hashiPays) }
}

/** Spend these BCH coins on PUSD or MUSD, leaving room for the fees (see `buyWith`). */
export function prepareTokenBuy(params: {
  asset: 'PUSD' | 'MUSD'
  coins: WalletUtxo[]
  receive: WalletAddress
  minOutput?: bigint
}): Promise<PreparedTrade> {
  const availableSats = params.coins.reduce((sum, c) => sum + c.value, 0n)
  return buyWith({ ...params, availableSats })
}

/**
 * Sell PUSD or MUSD for BCH. The proceeds go to `proceedsTo`: the person's own address, or a bridge's deposit
 * address so the sale and the deposit are one transaction (one approval). With Hashi paying the fee, the proceeds
 * are the whole sale.
 */
export async function prepareTokenSell(params: {
  asset: 'PUSD' | 'MUSD'
  amount: bigint
  coins: WalletUtxo[]
  receive: WalletAddress
  proceedsTo: string
  minOutput?: bigint
}): Promise<PreparedTrade> {
  const category = BCH_ASSETS[params.asset].category
  const coins = pickTokenCoins(params.coins, category, params.amount)
  if (!coins) throw new Error(`Not enough ${params.asset} in this wallet`)
  const result = await sponsored(params.proceedsTo, (coin) =>
    getRouter().build({
      sell: category,
      buy: 'bch',
      amount: params.amount,
      side: 'sell',
      funding: funding(coins, coin),
      receiveAddress: params.receive.token,
      changeAddress: params.proceedsTo,
      ...(params.minOutput === undefined ? {} : { minOutput: params.minOutput }),
    }),
  )
  return { build: result.build, owners: owners(coins), ...withHashi(result.hashiPays) }
}

/**
 * Spend exactly `amountSats` of the wallet's plain BCH on PUSD or MUSD (a swap that stays on Bitcoin Cash): the
 * pools get what is left after the fees (see `buyWith`; every coin it takes adds to the miner fee), and the rest of
 * the funding coins comes back as change.
 */
export async function prepareBchBuy(params: {
  asset: 'PUSD' | 'MUSD'
  amountSats: bigint
  coins: WalletUtxo[]
  receive: WalletAddress
  minOutput?: bigint
}): Promise<PreparedTrade> {
  const coins = pickBchCoins(params.coins, params.amountSats)
  if (!coins) throw new Error('Not enough BCH in this wallet')
  return buyWith({ ...params, coins, availableSats: params.amountSats })
}

/**
 * PUSD ⇄ MUSD in one transaction (the Router's "combined" route through both tokens' pools). The Router's fee is
 * paid in the sold token on top of `amount`. No BCH comes out of the trade, so its miner fee comes from Hashi's fee
 * coin (a wallet with no plain BCH can trade) or, when Hashi can't pay, from a little plain BCH in the wallet (a
 * live build with token coins only failed with `insufficient_funds`).
 */
export async function prepareTokenSwap(params: {
  from: 'PUSD' | 'MUSD'
  to: 'PUSD' | 'MUSD'
  amount: bigint
  coins: WalletUtxo[]
  receive: WalletAddress
  minOutput?: bigint
}): Promise<PreparedTrade> {
  const sold = BCH_ASSETS[params.from].category
  const tokenCoins = pickTokenCoins(params.coins, sold, params.amount + routerFeeTokens(params.amount))
  if (!tokenCoins)
    throw new Error(`Not enough ${params.from} in this wallet (the 0.1% Cauldron fee comes on top)`)
  const router = getRouter()
  let used = tokenCoins
  const result = await sponsored(params.receive.plain, async (coin) => {
    used = tokenCoins
    if (!coin) {
      const quote = await router.quote({
        sell: sold,
        buy: routerAsset(params.to),
        amount: params.amount,
        side: 'sell',
      })
      const needSats = bchForTokenSwap(quote.pools)
      const bchCoins = pickBchCoins(params.coins, needSats)
      if (!bchCoins) {
        throw new Error(
          `Keep a little BCH in this wallet for the network fee: about ${Number(needSats) / 1e8} BCH for this trade`,
        )
      }
      used = [...tokenCoins, ...bchCoins]
    }
    return router.build({
      sell: sold,
      buy: routerAsset(params.to),
      amount: params.amount,
      side: 'sell',
      funding: funding(used, coin),
      receiveAddress: params.receive.token,
      changeAddress: params.receive.plain,
      ...(params.minOutput === undefined ? {} : { minOutput: params.minOutput }),
    })
  })
  return { build: result.build, owners: owners(used), ...withHashi(result.hashiPays) }
}

/** The sats a build pays to `address` (for a sale: the proceeds that reach that address). */
export const satsPaidTo = (build: RouterBuild, address: string) =>
  satsPaidInTx(build.unsigned_tx_hex, address)

/** The plain BCH (no tokens) a transaction, signed or not, pays to `address`. */
export function satsPaidInTx(txHex: string, address: string): bigint {
  const tx = decodeTransaction(hexToBin(txHex))
  if (typeof tx === 'string') throw new Error(tx)
  let total = 0n
  for (const output of tx.outputs) {
    if (output.token) continue
    const decoded = lockingBytecodeToCashAddress({
      bytecode: output.lockingBytecode,
      prefix: BCH_ADDRESS_PREFIX,
    })
    if (typeof decoded !== 'string' && decoded.address === address) total += output.valueSatoshis
  }
  return total
}
