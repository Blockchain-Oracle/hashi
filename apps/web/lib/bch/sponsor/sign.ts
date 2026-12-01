import {
  encodeLockingBytecodeP2pkh,
  generateSigningSerializationBch,
  hash160,
  hash256,
  type Output,
  secp256k1,
  type TransactionCommon,
} from '@bitauth/libauth'

/**
 * Signs one P2PKH input with a Schnorr signature: what Hashi's server does to its own fee coin, and what tests do
 * to play a wallet. `sighash` is the signing serialization type (0x41 = ALL | FORKID; Hashi's fee coin uses 0x61,
 * which also covers every spent coin). Returns the transaction with that input unlocked.
 */
export function signP2pkhInput(
  transaction: TransactionCommon,
  sourceOutputs: Output[],
  inputIndex: number,
  privateKey: Uint8Array,
  sighash: number,
): TransactionCommon {
  const publicKey = secp256k1.derivePublicKeyCompressed(privateKey)
  if (typeof publicKey === 'string') throw new Error(publicKey)
  const coveredBytecode = encodeLockingBytecodeP2pkh(hash160(publicKey))
  const serialization = generateSigningSerializationBch(
    { inputIndex, sourceOutputs, transaction },
    { coveredBytecode, signingSerializationType: Uint8Array.of(sighash) },
  )
  const signature = secp256k1.signMessageHashSchnorr(privateKey, hash256(serialization))
  if (typeof signature === 'string') throw new Error(signature)
  const unlockingBytecode = Uint8Array.from([
    signature.length + 1,
    ...signature,
    sighash,
    publicKey.length,
    ...publicKey,
  ])
  return {
    ...transaction,
    inputs: transaction.inputs.map((input, i) =>
      i === inputIndex ? { ...input, unlockingBytecode } : input,
    ),
  }
}
