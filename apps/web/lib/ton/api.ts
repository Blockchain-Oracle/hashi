import { z } from 'zod'
import { tonAccount } from '@/lib/address'
import { TONAPI_URL, TONCENTER_URL } from '@/lib/constants/providers'
import { fetchJson, ProviderError } from '@/lib/http'

/**
 * What TON shows: balances, a token account, and whether an address was paid. Two public servers, neither with a key;
 * each allows about one request a second, so the second answers when the first is busy.
 */

const PROVIDER = 'TON'

/** The first answer of the two. */
async function either<T>(
  first: () => Promise<T>,
  second: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  try {
    return await first()
  } catch (error) {
    if (signal?.aborted) throw error
    return second()
  }
}

const init = (signal?: AbortSignal) => (signal ? { signal } : {})

function raw(address: string): string {
  const account = tonAccount(address)
  if (!account) throw new Error(`Not a TON address: ${address}`)
  const hash = [...account.hash].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `${account.workchain === 0 ? 0 : -1}:${hash}`
}

/** GRAM in a wallet, in nanogram. */
export function getGram(owner: string, signal?: AbortSignal): Promise<bigint> {
  return either(
    async () => {
      const url = `${TONCENTER_URL}/accountStates?address=${owner}&include_boc=false`
      const schema = z.object({ accounts: z.array(z.object({ balance: z.string() })) })
      const [account] = (await fetchJson(PROVIDER, url, schema, init(signal))).accounts
      return BigInt(account?.balance ?? 0)
    },
    async () => {
      const schema = z.object({ balance: z.number() })
      return BigInt(
        (await fetchJson(PROVIDER, `${TONAPI_URL}/accounts/${owner}`, schema, init(signal))).balance,
      )
    },
    signal,
  )
}

/** The person's own account for a token, and what it holds. Undefined when they never held it. */
export function getTokenAccount(
  owner: string,
  token: string,
  signal?: AbortSignal,
): Promise<{ address: string; balance: bigint } | undefined> {
  return either(
    async () => {
      const url = `${TONCENTER_URL}/jetton/wallets?owner_address=${owner}&jetton_address=${token}&limit=1`
      const schema = z.object({
        jetton_wallets: z.array(z.object({ address: z.string(), balance: z.string() })),
      })
      const [held] = (await fetchJson(PROVIDER, url, schema, init(signal))).jetton_wallets
      return held && { address: held.address, balance: BigInt(held.balance) }
    },
    async () => {
      const schema = z.object({ balance: z.string(), wallet_address: z.object({ address: z.string() }) })
      try {
        const held = await fetchJson(
          PROVIDER,
          `${TONAPI_URL}/accounts/${owner}/jettons/${token}`,
          schema,
          init(signal),
        )
        return { address: held.wallet_address.address, balance: BigInt(held.balance) }
      } catch (error) {
        if (error instanceof ProviderError && error.status === 404) return undefined
        throw error
      }
    },
    signal,
  )
}

const hex = (base64: string) =>
  [...atob(base64)].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('')

/**
 * The transaction that paid an address at least `least` of a coin (`token` null is GRAM), as its hash; undefined when
 * there is none. Only for an address made for one payment, like a bridge's deposit address.
 */
export function tonPaymentTo(
  address: string,
  token: string | null,
  least: bigint,
): Promise<string | undefined> {
  return either(
    async () => {
      if (token === null) {
        const schema = z.object({
          transactions: z.array(
            z.object({
              trace_id: z.string(),
              in_msg: z.object({ value: z.string().nullish(), source: z.string().nullish() }).nullish(),
            }),
          ),
        })
        const url = `${TONCENTER_URL}/transactions?account=${address}&limit=20&sort=asc`
        const paid = (await fetchJson(PROVIDER, url, schema)).transactions.find(
          (t) => t.in_msg?.source && BigInt(t.in_msg.value ?? 0) >= least,
        )
        return paid && hex(paid.trace_id)
      }
      const schema = z.object({
        jetton_transfers: z.array(
          z.object({ trace_id: z.string(), amount: z.string(), transaction_aborted: z.boolean() }),
        ),
      })
      const url = `${TONCENTER_URL}/jetton/transfers?owner_address=${address}&direction=in&jetton_master=${token}&limit=20&sort=asc`
      const paid = (await fetchJson(PROVIDER, url, schema)).jetton_transfers.find(
        (t) => !t.transaction_aborted && BigInt(t.amount) >= least,
      )
      return paid && hex(paid.trace_id)
    },
    async () => {
      const mine = z.object({ address: z.string() }).optional()
      const schema = z.object({
        events: z.array(
          z.object({
            event_id: z.string(),
            in_progress: z.boolean(),
            actions: z.array(
              z.object({
                status: z.string(),
                TonTransfer: z.object({ amount: z.number(), recipient: mine }).optional(),
                JettonTransfer: z
                  .object({ amount: z.string(), recipient: mine, jetton: z.object({ address: z.string() }) })
                  .optional(),
              }),
            ),
          }),
        ),
      })
      const { events } = await fetchJson(
        PROVIDER,
        `${TONAPI_URL}/accounts/${address}/events?limit=20`,
        schema,
      ).catch((error: unknown) => {
        // An address nobody has paid is not known at all.
        if (error instanceof ProviderError && error.status === 404) return { events: [] }
        throw error
      })
      const own = raw(address)
      const master = token && raw(token)
      const paid = events.find((event) =>
        event.actions.some(({ status, TonTransfer: gram, JettonTransfer: held }) => {
          if (status !== 'ok') return false
          if (master === null) return gram?.recipient?.address === own && BigInt(gram.amount) >= least
          return (
            held?.recipient?.address === own && held.jetton.address === master && BigInt(held.amount) >= least
          )
        }),
      )
      return paid && !paid.in_progress ? paid.event_id : undefined
    },
  )
}
