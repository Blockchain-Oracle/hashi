import {
  binToHex,
  encodeTransaction,
  generateSigningSerializationBCH,
  hash160,
  hash256,
  hexToBin,
  SigningSerializationFlag,
  secp256k1,
  type TransactionCommon,
} from '@bitauth/libauth'
import type { DappConnectionManager } from '@wizardconnect/dapp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WALLET_SIGN_TIMEOUT_MS } from '@/lib/constants/limits'
import { askWallet, WalletSignError } from './ask-wallet'

/**
 * Asking the Bitcoin Cash wallet to sign, with a stand-in for the WizardConnect manager: what each kind of answer
 * reads as, and the timeout that withdraws the request. (Keeping the relay open while the page is hidden is checked
 * in a browser: it needs the page's own event path from document to window.)
 */

const REQUEST = { transaction: { transaction: '02', sourceOutputs: [], broadcast: false }, inputPaths: [] }
/** No wallet inputs to check: these tests are about the answer, not the signature (that is tested below). */
const NO_CHECK = { unsigned: '', sourceOutputs: [], walletInputs: [] }

function manager(
  answer: (signal?: AbortSignal) => Promise<{ signedTransaction?: string; error?: string }>,
  walletName = 'Paytaca',
) {
  return {
    walletName,
    signTransaction: vi.fn((_request: unknown, options?: { signal?: AbortSignal }) =>
      answer(options?.signal),
    ),
  } as unknown as DappConnectionManager
}

async function failure(m: DappConnectionManager) {
  const error = await askWallet(m, REQUEST as never, NO_CHECK).catch((e: unknown) => e)
  expect(error).toBeInstanceOf(WalletSignError)
  return error as WalletSignError
}

afterEach(() => {
  vi.useRealTimers()
})

/** A one-input P2PKH spend of `owner`'s coin, signed the way wallets sign WizardConnect requests (0x61, Schnorr). */
function spend(owner: Uint8Array, signer: Uint8Array) {
  const pub = (key: Uint8Array) => secp256k1.derivePublicKeyCompressed(key) as Uint8Array
  const lockingBytecode = hexToBin(`76a914${binToHex(hash160(pub(owner)))}88ac`)
  const sourceOutputs = [{ lockingBytecode, valueSatoshis: 10_000n }]
  const transaction: TransactionCommon = {
    version: 2,
    locktime: 0,
    inputs: [
      {
        outpointTransactionHash: new Uint8Array(32).fill(7),
        outpointIndex: 0,
        sequenceNumber: 0xffffffff,
        unlockingBytecode: new Uint8Array(),
      },
    ],
    outputs: [{ lockingBytecode, valueSatoshis: 9_000n }],
  }
  const type =
    SigningSerializationFlag.allOutputs | SigningSerializationFlag.utxos | SigningSerializationFlag.forkId
  const digest = hash256(
    generateSigningSerializationBCH(
      { inputIndex: 0, sourceOutputs, transaction },
      { coveredBytecode: lockingBytecode, signingSerializationType: Uint8Array.of(type) },
    ),
  )
  const signature = secp256k1.signMessageHashSchnorr(signer, digest) as Uint8Array
  const unsigned = binToHex(encodeTransaction(transaction))
  transaction.inputs[0] = {
    ...(transaction.inputs[0] as (typeof transaction.inputs)[number]),
    unlockingBytecode: hexToBin(`41${binToHex(signature)}${type.toString(16)}21${binToHex(pub(signer))}`),
  }
  return {
    hex: binToHex(encodeTransaction(transaction)),
    /** The same transaction paying a different output: not what the wallet was asked to sign. */
    altered: binToHex(
      encodeTransaction({ ...transaction, outputs: [{ lockingBytecode, valueSatoshis: 1n }] }),
    ),
    check: { unsigned, sourceOutputs, walletInputs: [0] },
  }
}

describe('askWallet', () => {
  const mine = new Uint8Array(32).fill(1)
  const other = new Uint8Array(32).fill(2)

  it('returns the signed transaction once the wallet’s signature checks out', async () => {
    const { hex, check } = spend(mine, mine)
    await expect(
      askWallet(
        manager(async () => ({ signedTransaction: hex })),
        REQUEST as never,
        check,
      ),
    ).resolves.toBe(hex)
  })

  it('refuses a signature made with a key that does not own the coin, before anything is broadcast', async () => {
    const { hex, check } = spend(mine, other)
    const error = await askWallet(
      manager(async () => ({ signedTransaction: hex })),
      REQUEST as never,
      check,
    ).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(WalletSignError)
    expect((error as WalletSignError).problem).toBe('refused')
    expect((error as Error).message).toContain('Is the wallet open in Paytaca the one you connected?')
  })

  it('refuses an answer that is not the transaction the wallet was asked to sign', async () => {
    const { altered, check } = spend(mine, mine)
    const error = await askWallet(
      manager(async () => ({ signedTransaction: altered })),
      REQUEST as never,
      check,
    ).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(WalletSignError)
    expect((error as Error).message).toContain('sent back a different transaction')
  })

  it('says "declined" only when the wallet says the person said no', async () => {
    const declined = await failure(manager(() => Promise.reject(new Error('User rejected'))))
    expect(declined.problem).toBe('declined')
    expect(declined.message).toBe('You declined in Paytaca. Nothing was sent.')
  })

  it('passes on any other refusal in the wallet’s own words', async () => {
    const refused = await failure(
      manager(
        () => Promise.reject(new Error('Source output does not belong to derivation path m/0/3')),
        'Selene',
      ),
    )
    expect(refused.problem).toBe('refused')
    expect(refused.message).toContain('Selene could not sign this: Source output does not belong')
  })

  it('tells a lost relay apart from a refusal', async () => {
    const lost = await failure(manager(() => Promise.reject(new Error('relay connection closed by us'))))
    expect(lost.problem).toBe('unreachable')
    expect(lost.message).toContain('could not reach Paytaca')
    expect(lost.detail).toBe('relay connection closed by us')
  })

  it('withdraws a request the wallet never answers', async () => {
    vi.useFakeTimers()
    let seen: AbortSignal | undefined
    const m = manager(
      (signal) =>
        new Promise((_, reject) => {
          seen = signal
          signal?.addEventListener('abort', () =>
            reject(new DOMException('Hashi stopped waiting', 'AbortError')),
          )
        }),
    )
    const pending = askWallet(m, REQUEST as never, NO_CHECK).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(WALLET_SIGN_TIMEOUT_MS)
    const error = (await pending) as WalletSignError
    expect(seen?.aborted).toBe(true)
    expect(error.problem).toBe('timeout')
  })
})
