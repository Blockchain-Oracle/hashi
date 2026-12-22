// What this browser keeps of earlier swaps: the last few started here with the key that lets this card change them,
// any deposit a wallet sent that Hashi hasn't heard of yet (so trying again reports that one instead of paying twice),
// and the paying wallet as it stood before it was asked to send (so a reply that never came is checked before the
// wallet is asked again). Never an address: a swap lands only where the person connects or types it, every time.
// Storage can be missing in a sandbox; then the card asks again.

const KEY = 'hashi-card'
const KEPT_SWAPS = 5

/** A deposit the wallet made (or signed) for a swap, kept until Hashi has it. */
export type PendingDeposit =
  | { hash: string }
  | {
      auth: {
        from: string
        validAfter: string
        validBefore: string
        nonce: string
        v: number
        r: string
        s: string
      }
    }

/**
 * The paying wallet just before it was asked to send a deposit: its transaction count (pending ones included) and its
 * balance of the coin. A deposit that went out changes one of them, even when the wallet's reply never came back.
 */
export type PayAttempt = {
  chainId: number
  /** Null for the network's own coin. */
  token: string | null
  owner: string
  nonce: number
  balance: string
}

type Kept = {
  swaps?: string[]
  keys?: Record<string, string>
  pending?: Record<string, PendingDeposit>
  attempts?: Record<string, PayAttempt>
}

function read(): Kept {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Kept
  } catch {
    return {}
  }
}

/** Writes a change, and drops the addresses an earlier version of the card kept (dest, refund:…, payout:…). */
function write(patch: Partial<Kept>) {
  try {
    const { swaps, keys, pending, attempts } = { ...read(), ...patch }
    localStorage.setItem(KEY, JSON.stringify({ swaps, keys, pending, attempts }))
  } catch {}
}
/** A swap started here, and its key; only the last few are kept, with their keys and pending deposits. */
export function rememberSwap(id: string, key: string) {
  const kept = read()
  const swaps = [id, ...(kept.swaps ?? []).filter((s) => s !== id)].slice(0, KEPT_SWAPS)
  const only = <T>(map: Record<string, T> | undefined) =>
    Object.fromEntries(Object.entries(map ?? {}).filter(([swap]) => swaps.includes(swap)))
  write({
    swaps,
    keys: { ...only(kept.keys), [id]: key },
    pending: only(kept.pending),
    attempts: only(kept.attempts),
  })
}
export const keyFor = (id: string) => read().keys?.[id]

/**
 * Per-swap records that guard against paying twice, held in memory first: browser storage can fail without a word,
 * and a retry that can't see them would pay again. Storage is the copy for a card opened again later.
 */
function perSwap<F extends 'pending' | 'attempts'>(field: F) {
  type Value = NonNullable<Kept[F]>[string]
  const here = new Map<string, Value>()
  const get = (id: string): Value | undefined => here.get(id) ?? (read()[field]?.[id] as Value | undefined)
  const set = (id: string, value: Value | undefined) => {
    if (value) here.set(id, value)
    else here.delete(id)
    const all = { ...read()[field] } as Record<string, Value>
    if (value) all[id] = value
    else delete all[id]
    write(
      field === 'pending'
        ? { pending: all as NonNullable<Kept['pending']> }
        : { attempts: all as NonNullable<Kept['attempts']> },
    )
  }
  return [get, set] as const
}

/** Deposits the wallet made but Hashi hasn't been told of yet. */
export const [pendingDeposit, rememberPending] = perSwap('pending')
/** The paying wallet before an ask whose answer isn't known yet. */
export const [payAttempt, rememberAttempt] = perSwap('attempts')
export const lastSwapId = () => read().swaps?.[0]
