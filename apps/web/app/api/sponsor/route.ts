import { hexToBin, type Output } from '@bitauth/libauth'
import { z } from 'zod'
import { reserveCoin, SponsorRefusal, signSponsored, sponsorStatus } from '@/lib/bch/sponsor/wallet.server'
import { createLimiter } from '@/lib/relay/policy'

/**
 * Gas on us, Bitcoin Cash side (lib/bch/sponsor). GET: whether Hashi pays Bitcoin Cash network fees right now, and
 * the fee wallet's address (to top it up). POST `coin`: hold one of its coins for a swap. POST `sign`: Hashi's
 * signature on that coin in the swap's transaction, before the wallet signs its own coins.
 */

const perIp = createLimiter(40, 10 * 60_000)

const hex = z.string().regex(/^[0-9a-f]*$/)
const wireOutput = z.object({
  value: z.string().regex(/^\d+$/),
  lockingHex: hex,
  token: z
    .object({
      category: z.string().regex(/^[0-9a-f]{64}$/),
      amount: z.string().regex(/^\d+$/),
      nft: z.object({ capability: z.enum(['none', 'mutable', 'minting']), commitment: hex }).optional(),
    })
    .optional(),
})

const requestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('coin'), minSats: z.string().regex(/^\d{1,9}$/) }),
  z.object({
    action: z.literal('sign'),
    ticket: z.string().regex(/^[0-9a-f]{32}$/),
    tx: hex.max(400_000),
    sourceOutputs: z.array(wireOutput).max(400),
  }),
])

function toOutput(o: z.infer<typeof wireOutput>): Output {
  return {
    valueSatoshis: BigInt(o.value),
    lockingBytecode: hexToBin(o.lockingHex),
    ...(o.token
      ? {
          token: {
            category: hexToBin(o.token.category),
            amount: BigInt(o.token.amount),
            ...(o.token.nft
              ? { nft: { capability: o.token.nft.capability, commitment: hexToBin(o.token.nft.commitment) } }
              : {}),
          },
        }
      : {}),
  }
}

export async function GET() {
  return Response.json(await sponsorStatus(), { headers: { 'cache-control': 'no-store' } })
}

export async function POST(request: Request) {
  const parsed = requestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: 'Malformed request' }, { status: 400 })
  const ip = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown'
  if (!perIp(ip)) return Response.json({ error: 'Too many requests; try again soon' }, { status: 429 })
  const body = parsed.data
  try {
    if (body.action === 'coin') return Response.json(await reserveCoin(BigInt(body.minSats)))
    return Response.json(await signSponsored(body.ticket, body.tx, body.sourceOutputs.map(toOutput)))
  } catch (error) {
    if (error instanceof SponsorRefusal)
      return Response.json({ error: error.message }, { status: error.status })
    console.error('sponsor', error)
    return Response.json({ error: 'Hashi could not pay this fee' }, { status: 500 })
  }
}
