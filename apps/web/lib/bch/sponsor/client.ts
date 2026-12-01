import { binToHex, type Output } from '@bitauth/libauth'
import { z } from 'zod'
import { BCH_GAS_ON_US } from '@/lib/constants/features'

/**
 * The swap side of gas on us: asks Hashi's server (`/api/sponsor`) for one of its fee coins, then for its signature
 * on the transaction built with it. Every failure (switched off, out of coins, a refusal, no answer) comes back as
 * `undefined`, and the swap is built the way it was before, with the wallet paying its own fee. Relative URLs: on
 * the chat card's server they resolve to hashi.cash (apps/mcp/engine/site.ts).
 */

export interface SponsorCoin {
  /** The server's hold on this coin, sent back with the transaction to sign. */
  ticket: string
  txid: string
  vout: number
  value: bigint
  /** Hashi's P2PKH locking script, hex: where what the fee leaves of the coin goes back. */
  lockingHex: string
}

const coinSchema = z.object({
  ticket: z.string(),
  txid: z.string().regex(/^[0-9a-f]{64}$/),
  vout: z.number().int().min(0),
  value: z.string().regex(/^\d+$/),
  lockingHex: z.string().regex(/^76a914[0-9a-f]{40}88ac$/),
})

const ASK_TIMEOUT_MS = 8_000

async function post(body: unknown): Promise<unknown> {
  const response = await fetch('/api/sponsor', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
  })
  if (!response.ok) return undefined
  return response.json()
}

/** One of Hashi's coins worth at least `minSats`, held for this swap for a few minutes; undefined when none. */
export async function reserveSponsorCoin(minSats: bigint): Promise<SponsorCoin | undefined> {
  if (!BCH_GAS_ON_US) return undefined
  try {
    const parsed = coinSchema.safeParse(await post({ action: 'coin', minSats: minSats.toString() }))
    if (!parsed.success) return undefined
    return { ...parsed.data, value: BigInt(parsed.data.value) }
  } catch {
    return undefined
  }
}

/** A spent output as JSON: what the server needs to check the fee and sign over every coin. */
export function wireOutput(output: Output) {
  return {
    value: output.valueSatoshis.toString(),
    lockingHex: binToHex(output.lockingBytecode),
    ...(output.token
      ? {
          token: {
            category: binToHex(output.token.category),
            amount: output.token.amount.toString(),
            ...(output.token.nft
              ? {
                  nft: {
                    capability: output.token.nft.capability,
                    commitment: binToHex(output.token.nft.commitment),
                  },
                }
              : {}),
          },
        }
      : {}),
  }
}
export type WireOutput = ReturnType<typeof wireOutput>

const signedSchema = z.object({ tx: z.string().regex(/^[0-9a-f]+$/) })

/**
 * Hashi's signature on its own input of `txHex` (every other input as it is: the wallet's still unsigned). Returns
 * the transaction with Hashi's input unlocked, or undefined when the server refuses or can't be reached.
 */
export async function sponsorSign(
  coin: SponsorCoin,
  txHex: string,
  sourceOutputs: Output[],
): Promise<string | undefined> {
  try {
    const parsed = signedSchema.safeParse(
      await post({
        action: 'sign',
        ticket: coin.ticket,
        tx: txHex,
        sourceOutputs: sourceOutputs.map(wireOutput),
      }),
    )
    return parsed.success ? parsed.data.tx : undefined
  } catch {
    return undefined
  }
}
