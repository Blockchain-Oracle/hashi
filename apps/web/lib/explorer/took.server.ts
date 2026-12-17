import 'server-only'
import { z } from 'zod'
import { blockTime, transactionHeight } from '@/lib/bch/electrum'
import { CHAINS, type ChainId } from '@/lib/constants/chains'
import { BNB_RPC_URL, REOWN_RPC_URL } from '@/lib/constants/providers'
import { env } from '@/lib/env'
import { fetchJson } from '@/lib/http'
import { getTransactionTime } from '@/lib/solana/rpc'

/**
 * How long a swap took, from its quote to the block that holds its delivery. NEAR's own records can't say: they carry
 * no finish time, their "updated at" is rewritten days later, and out of Bitcoin Cash NEAR settles its side up to half
 * an hour before the money lands (measured over 37 swaps on 2026-12-16). The delivery's block is the one proof.
 */

/** A page never waits longer than this for a chain; the answer is kept for the next refresh. */
const WAIT_MS = 1_500

const rpcResult = z.object({ result: z.record(z.string(), z.unknown()).nullable().optional() })

async function evmRpc(url: string, method: string, params: unknown[]) {
  const body = { jsonrpc: '2.0', id: 1, method, params }
  return (await fetchJson('EVM RPC', url, rpcResult, { method: 'POST', body })).result ?? undefined
}

/** When a transaction's block was made, in seconds; undefined while unconfirmed, or on a chain Hashi has no node for. */
async function confirmedAt(chain: ChainId, txid: string): Promise<number | undefined> {
  if (chain === 'bch') {
    const height = await transactionHeight(txid)
    return height ? (await blockTime(height)) / 1000 : undefined
  }
  if (chain === 'solana') return getTransactionTime(txid)
  const network = CHAINS[chain]
  if (network.kind !== 'evm') return undefined
  const reown = `${REOWN_RPC_URL}?chainId=eip155:${network.evmChainId}&projectId=${env.NEXT_PUBLIC_REOWN_PROJECT_ID}`
  for (const url of chain === 'bsc' ? [reown, BNB_RPC_URL] : [reown]) {
    const receipt = await evmRpc(url, 'eth_getTransactionReceipt', [txid]).catch(() => undefined)
    const block = receipt && (await evmRpc(url, 'eth_getBlockByNumber', [receipt.blockNumber, false]))
    if (block) return Number(block.timestamp)
  }
  return undefined
}

/** A block's time never changes: kept for the life of the server, like the lookups still running. */
const known = new Map<string, number>()
const asking = new Map<string, Promise<number | undefined>>()

export async function tookSeconds(
  id: string,
  startedAt: number,
  delivery: { chain: ChainId; txid: string },
): Promise<number | undefined> {
  const kept = known.get(id)
  if (kept !== undefined) return kept
  let lookup = asking.get(id)
  if (!lookup) {
    lookup = confirmedAt(delivery.chain, delivery.txid)
      .then((at) => {
        const seconds = at === undefined ? 0 : Math.round(at - startedAt / 1000)
        if (seconds <= 0) return undefined
        known.set(id, seconds)
        return seconds
      })
      .catch(() => undefined)
      .finally(() => asking.delete(id))
    asking.set(id, lookup)
  }
  return Promise.race([lookup, new Promise<undefined>((resolve) => setTimeout(resolve, WAIT_MS))])
}
