import { binToHex, decodeTransaction, hexToBin } from '@bitauth/libauth'
import { sourceOutputToRelay } from '@wizardconnect/core/hdwalletv1-serialize'
import type { DappConnectionManager } from '@wizardconnect/dapp'
import type { RouterBuild } from '@/lib/providers/cauldron'
import { askWallet } from './ask-wallet'
import { outpointKey, type WalletAddress } from './wallet'

/**
 * Ask the connected wallet to sign a Cauldron Router build over WizardConnect, the way ParyonUSD's app and the
 * WizardConnect docs do it: the unsigned transaction as hex; one source output per input (pool inputs keep the
 * Router's unlocking bytecode, wallet inputs are empty), serialised with `sourceOutputToRelay`; `inputPaths` only
 * for the wallet's own inputs; `broadcast: false`, because Hashi broadcasts itself over Electrum.
 */
export async function signRouterBuild(
  manager: DappConnectionManager,
  build: RouterBuild,
  /** The wallet address behind each funding coin, keyed by `txid:vout`. */
  owners: Map<string, WalletAddress>,
  prompt: string,
): Promise<string> {
  const decoded = decodeTransaction(hexToBin(build.unsigned_tx_hex))
  if (typeof decoded === 'string') throw new Error(`The Router's transaction could not be read: ${decoded}`)

  // What each input spends: sent to the wallet, and used to check its signatures when they come back.
  const prevouts = decoded.inputs.map((_, i) => {
    const prevout = build.source_outputs[i]
    if (!prevout) throw new Error(`The Router sent no source output for input ${i}`)
    return {
      valueSatoshis: BigInt(prevout.value),
      lockingBytecode: hexToBin(prevout.locking_script_hex),
      ...(prevout.token
        ? { token: { category: hexToBin(prevout.token.category), amount: BigInt(prevout.token.amount) } }
        : {}),
    }
  })
  const sourceOutputs = decoded.inputs.map((input, i) =>
    sourceOutputToRelay({
      outpointTransactionHash: input.outpointTransactionHash,
      outpointIndex: input.outpointIndex,
      unlockingBytecode: input.unlockingBytecode,
      sequenceNumber: input.sequenceNumber,
      ...(prevouts[i] as (typeof prevouts)[number]),
    }),
  )

  const inputPaths = build.inputs_to_sign.map((i): [number, string, number] => {
    const input = decoded.inputs[i]
    if (!input) throw new Error(`The Router asked to sign input ${i}, which does not exist`)
    const owner = owners.get(outpointKey(binToHex(input.outpointTransactionHash), input.outpointIndex))
    if (!owner) throw new Error(`Input ${i} is not one of this wallet's coins`)
    return [i, owner.path, owner.index]
  })

  // askWallet keeps the relay open while the person is in their wallet, words any failure and checks the wallet's
  // own signatures before this returns (lib/bch/ask-wallet.ts).
  return askWallet(
    manager,
    {
      transaction: {
        transaction: build.unsigned_tx_hex,
        sourceOutputs,
        broadcast: false,
        userPrompt: prompt,
      },
      inputPaths,
    },
    { unsigned: build.unsigned_tx_hex, sourceOutputs: prevouts, walletInputs: build.inputs_to_sign },
  )
}
