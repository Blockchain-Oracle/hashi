import {
  binToHex,
  decodeTransaction,
  encodeTransaction,
  hexToBin,
  type Output,
  type TransactionCommon,
} from '@bitauth/libauth'
import type { FundingUtxo, RouterBuild } from '@/lib/providers/cauldron'
import type { SponsorCoin } from './client'
import { DUST_SATS, signedSize } from './policy'

/**
 * Putting Hashi's fee coin into a Cauldron Router build. The Router is given the coin as one more funding coin, but
 * it spends a funding coin only when it needs one: it takes Hashi's when the person's coins can't cover the trade
 * and its fee (PUSD ⇄ MUSD from a wallet with no plain BCH, or a buy with every sat), and leaves it out otherwise
 * (live, 1 Dec). Left out, Hashi's coin is appended as the last input. Either way the change is then split back
 * out: the person's change becomes exactly what their own coins and the trade leave (as if the network fee were
 * zero), and a new last output returns the rest of Hashi's coin. Outputs are never removed or moved, and inputs
 * only appended, because a pool's covenant checks the output at its own input's index.
 */

/** Hashi's coin as Router funding. */
export function sponsorFunding(coin: SponsorCoin): FundingUtxo {
  return { txid: coin.txid, vout: coin.vout, value: coin.value, scriptHex: coin.lockingHex }
}

/** The Router's source outputs as libauth outputs, in input order. */
export function routerSourceOutputs(build: RouterBuild): Output[] {
  return build.source_outputs.map((o) => ({
    valueSatoshis: BigInt(o.value),
    lockingBytecode: hexToBin(o.locking_script_hex),
    ...(o.token ? { token: { category: hexToBin(o.token.category), amount: BigInt(o.token.amount) } } : {}),
  }))
}

export interface SponsoredTx {
  /** The transaction to have Hashi sign (Hashi's input and the wallet's still unsigned). */
  hex: string
  sourceOutputs: Output[]
  /** The build's `source_outputs` with Hashi's coin in place (appended when the Router left it out). */
  routerSourceOutputs: RouterBuild['source_outputs']
  sponsorIndex: number
  /** What Hashi's coin pays: the fee, plus any top-up of the person's change to dust. */
  cost: bigint
}

/**
 * The Router's build with Hashi paying its network fee. Undefined when it built no change output, or when what would
 * come back to Hashi is under dust (then it is built without Hashi).
 */
export function sponsorRouterBuild(
  build: RouterBuild,
  coin: SponsorCoin,
  changeLockingHex: string,
): SponsoredTx | undefined {
  const decoded = decodeTransaction(hexToBin(build.unsigned_tx_hex))
  if (typeof decoded === 'string') return undefined
  let tx: TransactionCommon = decoded
  let wire = build.source_outputs
  let sponsorIndex = tx.inputs.findIndex(
    (input) => binToHex(input.outpointTransactionHash) === coin.txid && input.outpointIndex === coin.vout,
  )
  if (sponsorIndex === -1) {
    // The person's coins covered it all: Hashi's coin goes in last, and the fee the Router took comes back below.
    sponsorIndex = tx.inputs.length
    tx = {
      ...tx,
      inputs: [
        ...tx.inputs,
        {
          outpointTransactionHash: hexToBin(coin.txid),
          outpointIndex: coin.vout,
          sequenceNumber: 0xffffffff,
          unlockingBytecode: new Uint8Array(),
        },
      ],
    }
    wire = [...wire, { value: coin.value.toString(), locking_script_hex: coin.lockingHex }]
  }
  const sourceOutputs = routerSourceOutputs({ ...build, source_outputs: wire })
  let changeIndex = -1
  tx.outputs.forEach((output, i) => {
    if (!output.token && binToHex(output.lockingBytecode) === changeLockingHex) changeIndex = i
  })
  const change = tx.outputs[changeIndex]
  if (!change) return undefined

  const inSats = sourceOutputs.reduce((sum, o) => sum + o.valueSatoshis, 0n)
  const outSats = tx.outputs.reduce((sum, o) => sum + o.valueSatoshis, 0n)
  const others = outSats - change.valueSatoshis
  // Everything but Hashi's coin, less everything but the change: the person's change with no network fee.
  const personChange = inSats - coin.value - others
  const kept = personChange >= DUST_SATS ? personChange : DUST_SATS

  const draft: TransactionCommon = {
    ...tx,
    outputs: [
      ...tx.outputs.map((o, i) => (i === changeIndex ? { ...o, valueSatoshis: kept } : o)),
      { lockingBytecode: hexToBin(coin.lockingHex), valueSatoshis: 0n },
    ],
  }
  const fee = signedSize(draft, sponsorIndex)
  const back = inSats - others - kept - fee
  if (back < DUST_SATS) return undefined
  const outputs = draft.outputs.map((o, i) =>
    i === draft.outputs.length - 1 ? { ...o, valueSatoshis: back } : o,
  )
  return {
    hex: binToHex(encodeTransaction({ ...draft, outputs })),
    sourceOutputs,
    routerSourceOutputs: wire,
    sponsorIndex,
    cost: coin.value - back,
  }
}
