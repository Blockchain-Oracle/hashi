/**
 * How wallets say the person said no. viem and the Solana adapters word it like the first ones; Solflare's whole answer is
 * "Transaction cancelled", also when it is set to devnet; TronLink says "Confirmation declined by user" or "The user
 * rejected connection"; TON Connect names the error `UserRejectsError` and the wallet's own words follow.
 */
const WORDS =
  /user (has )?(rejected|denied|declined|cancell?ed|aborted|closed)|(rejected|denied|declined|cancell?ed) by (the )?user|rejected the request|request (was )?(rejected|cancell?ed)|denied transaction|^(transaction )?cancell?ed\.?$|UserRejects|reject request/i

/** EIP-1193's code for a no, which wallets on the other networks use too. */
const REJECTED = 4001

/** Whether a wallet's error means the person said no, looking into the errors it wraps. */
export function saidNo(error: unknown): boolean {
  for (let at = error, depth = 0; at !== undefined && at !== null && depth < 5; depth++) {
    if (typeof at === 'string') return WORDS.test(at)
    if (typeof at !== 'object') return false
    const { code, name, message, cause, error: inner } = at as Record<string, unknown>
    if (code === REJECTED || WORDS.test(`${name ?? ''}`) || WORDS.test(`${message ?? ''}`)) return true
    at = cause ?? inner
  }
  return false
}

/** A wallet's own words for what went wrong, whatever shape its error has. */
export function wordsOf(error: unknown): string {
  if (typeof error === 'string') return error
  const message = (error as { message?: unknown } | null)?.message
  return typeof message === 'string' && message ? message : 'no reason given'
}
