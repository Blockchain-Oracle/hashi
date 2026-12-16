import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token'
import { type Connection, PublicKey, SystemProgram, Transaction } from '@solana/web3.js'

/**
 * A transfer on Solana to a NEAR Intents deposit address: SOL itself (`mint` null), or USDC or USDT. The deposit
 * address is a fresh wallet, so its token account usually does not exist yet: a token transfer creates it first
 * (idempotently: a no-op if it exists), which is the token-account rent counted in the route's network fee.
 */
export async function solanaTransferTransaction({
  connection,
  owner,
  mint,
  to,
  amount,
  decimals,
}: {
  connection: Connection
  owner: string
  mint: string | null
  to: string
  amount: bigint
  decimals: number
}): Promise<Transaction> {
  const ownerKey = new PublicKey(owner)
  const toKey = new PublicKey(to)
  const transaction = new Transaction()
  transaction.feePayer = ownerKey
  transaction.recentBlockhash = (await connection.getLatestBlockhash('confirmed')).blockhash
  if (mint === null)
    return transaction.add(
      SystemProgram.transfer({ fromPubkey: ownerKey, toPubkey: toKey, lamports: amount }),
    )
  const mintKey = new PublicKey(mint)
  const from = getAssociatedTokenAddressSync(mintKey, ownerKey)
  // A deposit address may be a program-derived address, which has no private key; allow it as an owner.
  const destination = getAssociatedTokenAddressSync(mintKey, toKey, true)
  return transaction
    .add(createAssociatedTokenAccountIdempotentInstruction(ownerKey, destination, toKey, mintKey))
    .add(createTransferCheckedInstruction(from, mintKey, destination, ownerKey, amount, decimals))
}
