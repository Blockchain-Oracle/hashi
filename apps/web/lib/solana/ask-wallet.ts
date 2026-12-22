import { WalletSignError } from '@/lib/bch/ask-wallet'
import { SOLANA_KEYRING_RETRY_MS } from '@/lib/constants/limits'

/**
 * MetaMask offers its Solana account from a list of accounts, and signs with a separate keyring. The two can fall out
 * of step (MetaMask's own note on it: metamask-extension#37228): it connects and shows the address, then answers an
 * approval with these words, before its approval screen opens. It puts them back in step in the background each time it
 * is unlocked, so right after an unlock a few seconds are enough; otherwise locking and unlocking it is what helps.
 */
const NO_KEYRING = /KeyringController - Keyring not found/i

/**
 * Asks the Solana wallet to send. Only MetaMask's "Keyring not found" is asked again: it comes before the wallet sees
 * the transaction, so nothing can have been signed. Any other failure goes straight up, because a send whose answer was
 * lost may have gone out, and asking again could pay twice.
 */
export async function askSolana(
  send: () => Promise<string>,
  log: (step: string, detail: string) => void,
): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await send()
    } catch (error) {
      const words = error instanceof Error ? error.message : String(error)
      if (!NO_KEYRING.test(words)) throw error
      const pause = SOLANA_KEYRING_RETRY_MS[attempt]
      if (pause === undefined)
        throw new WalletSignError(
          'refused',
          'MetaMask could not open its Solana account, so nothing was sent. Lock MetaMask, unlock it, then approve again. If it still fails, connect another Solana wallet.',
          words,
        )
      log('wallet', `${words} Asking again in ${pause / 1000} s`)
      await new Promise((resolve) => setTimeout(resolve, pause))
    }
  }
}
