import { z } from 'zod'
import { BITCOIN_MAX_FEE_RATE } from '@/lib/constants/fees'
import { BITCOIN_APIS, BITCOIN_FEES_URL } from '@/lib/constants/providers'
import { fetchJson, ProviderError } from '@/lib/http'

/** Bitcoin through mempool.space, with Blockstream's copy of the same API behind it (github.com/Blockstream/esplora). */

const PROVIDER = 'Bitcoin'

async function read<T extends z.ZodType>(path: string, schema: T, signal?: AbortSignal): Promise<z.infer<T>> {
  let last: unknown
  for (const api of BITCOIN_APIS) {
    try {
      return await fetchJson(PROVIDER, `${api}${path}`, schema, signal ? { signal } : {})
    } catch (error) {
      if (signal?.aborted) throw error
      last = error
    }
  }
  throw last
}

export interface BitcoinCoin {
  txid: string
  vout: number
  value: number
  confirmed: boolean
}

const utxos = z.array(
  z.object({
    txid: z.string(),
    vout: z.number(),
    value: z.number(),
    status: z.object({ confirmed: z.boolean() }),
  }),
)

export async function getBitcoinCoins(address: string, signal?: AbortSignal): Promise<BitcoinCoin[]> {
  const coins = await read(`/address/${address}/utxo`, utxos, signal)
  return coins.map(({ status, ...coin }) => ({ ...coin, confirmed: status.confirmed }))
}

/** Sats per virtual byte for one of the next blocks. */
export async function getBitcoinFeeRate(signal?: AbortSignal): Promise<number> {
  const schema = z.object({ fastestFee: z.number().positive() })
  const { fastestFee } = await fetchJson(PROVIDER, BITCOIN_FEES_URL, schema, signal ? { signal } : {})
  if (fastestFee > BITCOIN_MAX_FEE_RATE)
    throw new ProviderError(PROVIDER, `Bitcoin's network fee reads far too high (${fastestFee} sats a byte)`)
  return fastestFee
}

/**
 * The transaction that paid an address at least `least` sats, in a block or on its way to one; undefined when there is
 * none. Only for an address made for one payment, like a bridge's deposit address.
 */
export async function bitcoinPaymentTo(address: string, least: bigint): Promise<string | undefined> {
  const schema = z.array(
    z.object({
      txid: z.string(),
      vout: z.array(z.object({ scriptpubkey_address: z.string().optional(), value: z.number() })),
    }),
  )
  const paid = (await read(`/address/${address}/txs`, schema)).find((tx) =>
    tx.vout.some((out) => out.scriptpubkey_address === address && BigInt(out.value) >= least),
  )
  return paid?.txid
}

/** Whether the network has a transaction, in a block or waiting for one. "No" only when every server said so. */
export async function bitcoinKnows(txid: string): Promise<boolean> {
  let unread: unknown
  for (const api of BITCOIN_APIS) {
    try {
      await fetchJson(PROVIDER, `${api}/tx/${txid}`, z.object({ txid: z.string() }))
      return true
    } catch (error) {
      if (!(error instanceof ProviderError && error.status === 404)) unread = error
    }
  }
  if (unread) throw unread
  return false
}

/** `spent`: a coin it pays with is gone, so this payment can never happen. */
export type BitcoinSent =
  | { state: 'sent' }
  | { state: 'spent' | 'refused'; reason: string }
  | { state: 'unknown' }

/**
 * Sends a signed payment. `refused` and `spent` only when a server said so and none may have taken it: one server calls
 * a coin gone just because it has not heard of the payment that made it, or because the other already took this one.
 */
export async function broadcastBitcoin(hex: string): Promise<BitcoinSent> {
  let unsure = false
  let spent: string | undefined
  let reason: string | undefined
  for (const api of BITCOIN_APIS) {
    try {
      const response = await fetch(`${api}/tx`, { method: 'POST', body: hex })
      const text = await response.text()
      if (response.ok || /already in (block ?chain|mempool)|already-(known|in-mempool)/i.test(text))
        return { state: 'sent' }
      if (response.status === 400) {
        const words = /"message":"([^"]+)"/.exec(text)?.[1] ?? text.slice(0, 120)
        if (/missingorspent|mempool-conflict/i.test(text)) spent ??= words
        else reason ??= words
      } else if (response.status >= 500) unsure = true
    } catch {
      unsure = true
    }
  }
  if (unsure) return { state: 'unknown' }
  if (spent) return { state: 'spent', reason: spent }
  return { state: 'refused', reason: reason ?? 'no Bitcoin server took it' }
}
