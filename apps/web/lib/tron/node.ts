import { z } from 'zod'
import { TRON_FINAL_MS } from '@/lib/constants/limits'
import { TRON_NODES } from '@/lib/constants/providers'
import { fetchJson, ProviderError } from '@/lib/http'
import { addressArgument, readUint } from './transaction'

/** Tron full nodes (developers.tron.network/reference): balances, fees, sending a signed payment, and its outcome. */

const PROVIDER = 'Tron'

function ask<T extends z.ZodType>(
  node: string,
  path: string,
  body: Record<string, unknown>,
  schema: T,
  signal?: AbortSignal,
): Promise<z.infer<T>> {
  return fetchJson(PROVIDER, `${node}/wallet/${path}`, schema, {
    method: 'POST',
    body,
    ...(signal ? { signal } : {}),
  })
}

/** The first node that answers. */
async function call<T extends z.ZodType>(
  path: string,
  body: Record<string, unknown>,
  schema: T,
  signal?: AbortSignal,
): Promise<z.infer<T>> {
  let last: unknown
  for (const node of TRON_NODES) {
    try {
      return await ask(node, path, body, schema, signal)
    } catch (error) {
      if (signal?.aborted) throw error
      last = error
    }
  }
  throw last
}

const blockSchema = z.object({
  blockID: z.string().length(64),
  block_header: z.object({ raw_data: z.object({ number: z.number(), timestamp: z.number() }) }),
})

export async function latestBlock(node?: string): Promise<{ id: string; number: number; at: number }> {
  const body = { detail: false }
  const { blockID, block_header } = await (node
    ? ask(node, 'getblock', body, blockSchema)
    : call('getblock', body, blockSchema))
  return { id: blockID, number: block_header.raw_data.number, at: block_header.raw_data.timestamp }
}

/** TRX in an account, in sun. One that was never used answers with nothing. */
export async function getTrx(owner: string, signal?: AbortSignal): Promise<bigint> {
  const account = await call(
    'getaccount',
    { address: owner, visible: true },
    z.object({ balance: z.number().optional() }),
    signal,
  )
  return BigInt(account.balance ?? 0)
}

export async function getTrc20(owner: string, token: string, signal?: AbortSignal): Promise<bigint> {
  const answer = await call(
    'triggerconstantcontract',
    {
      owner_address: owner,
      contract_address: token,
      function_selector: 'balanceOf(address)',
      parameter: addressArgument(owner),
      visible: true,
    },
    z.object({ constant_result: z.array(z.string()).optional() }),
    signal,
  )
  // No answer is not a balance of zero.
  if (!answer.constant_result?.[0]) throw new ProviderError(PROVIDER, 'The token did not answer')
  return readUint(answer.constant_result[0])
}

export interface TronPrices {
  /** Sun per unit of energy, and per byte of bandwidth. */
  energy: bigint
  byte: bigint
  memo: bigint
  /** Opening an account that has never been used, the network's fee and the contract's together. */
  account: bigint
}

/** What the network charges right now. Its voters change these from time to time. */
export async function getTronPrices(signal?: AbortSignal): Promise<TronPrices> {
  const { chainParameter } = await call(
    'getchainparameters',
    {},
    z.object({ chainParameter: z.array(z.object({ key: z.string(), value: z.number().optional() })) }),
    signal,
  )
  const read = (key: string) => BigInt(chainParameter.find((p) => p.key === key)?.value ?? 0)
  return {
    energy: read('getEnergyFee'),
    byte: read('getTransactionFee'),
    memo: read('getMemoFee'),
    account: read('getCreateNewAccountFeeInSystemContract') + read('getCreateAccountFee'),
  }
}

/** Energy and bandwidth an account can use without burning TRX (staked, rented, or the daily free allowance). */
export async function getTronAllowance(
  owner: string,
  signal?: AbortSignal,
): Promise<{ energy: bigint; bytes: bigint }> {
  const r = await call(
    'getaccountresource',
    { address: owner, visible: true },
    z.object({
      freeNetLimit: z.number().default(0),
      freeNetUsed: z.number().default(0),
      NetLimit: z.number().default(0),
      NetUsed: z.number().default(0),
      EnergyLimit: z.number().default(0),
      EnergyUsed: z.number().default(0),
    }),
    signal,
  )
  // A transfer takes its bandwidth whole from one allowance or the other, never from both.
  const bytes = Math.max(r.freeNetLimit - r.freeNetUsed, r.NetLimit - r.NetUsed, 0)
  return { energy: BigInt(Math.max(r.EnergyLimit - r.EnergyUsed, 0)), bytes: BigInt(bytes) }
}

/** Reasons a node gives for a payment it will never take. Anything else (busy, not in step) says nothing about it. */
const REFUSED = [
  'SIGERROR',
  'CONTRACT_VALIDATE_ERROR',
  'CONTRACT_EXE_ERROR',
  'BANDWITH_ERROR',
  'TAPOS_ERROR',
  'TOO_BIG_TRANSACTION_ERROR',
  'TRANSACTION_EXPIRATION_ERROR',
]

export type TronSent = { state: 'sent' } | { state: 'refused'; reason: string } | { state: 'unknown' }

/** Sends a signed payment. `refused` only when a node said so and none may have taken it. */
export async function broadcastTron(signedHex: string): Promise<TronSent> {
  let unsure = false
  let reason: string | undefined
  for (const node of TRON_NODES) {
    try {
      const answer = await ask(
        node,
        'broadcasthex',
        { transaction: signedHex },
        z.object({
          result: z.boolean().optional(),
          code: z.string().optional(),
          message: z.string().optional(),
        }),
      )
      if (answer.result || answer.code === 'DUP_TRANSACTION_ERROR') return { state: 'sent' }
      if (answer.code && REFUSED.includes(answer.code)) reason ??= answer.message ?? answer.code
    } catch (error) {
      // An HTTP refusal (too many requests) never reached the network; a lost connection may have.
      if (!(error instanceof ProviderError && error.status !== undefined && error.status < 500)) unsure = true
    }
  }
  if (unsure) return { state: 'unknown' }
  return { state: 'refused', reason: reason ?? 'no Tron server took it' }
}

export type TronFate = 'done' | 'failed' | 'never' | 'open'

/**
 * What became of a payment: in a block (`done`, or `failed` when the token refused to move and only the fee was spent),
 * proven to never happen (`never`: the network passed its expiry and has no trace of it), or still `open`. The trace
 * and the clock come from the same node, so one that lags behind cannot prove anything.
 */
export async function tronFate(txid: string, expires: number): Promise<TronFate> {
  let last: unknown
  for (const node of TRON_NODES) {
    try {
      // The clock first: a payment can only turn up after it, never before.
      const { at } = await latestBlock(node)
      const info = await ask(
        node,
        'gettransactioninfobyid',
        { value: txid },
        z.object({
          id: z.string().optional(),
          result: z.string().optional(),
          receipt: z.object({ result: z.string().optional() }).optional(),
        }),
      )
      if (info.id)
        return info.result === 'FAILED' || (info.receipt?.result ?? 'SUCCESS') !== 'SUCCESS'
          ? 'failed'
          : 'done'
      return at > expires + TRON_FINAL_MS ? 'never' : 'open'
    } catch (error) {
      last = error
    }
  }
  throw last
}
