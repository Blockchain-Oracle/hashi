import { z } from 'zod'
import { getLedger, swapsOf } from '@/lib/explorer/crossings.server'

/** Every address a Bitcoin Cash wallet has used, and one on each other network: far under this. */
const asked = z.object({ addresses: z.array(z.string().min(20).max(120)).min(1).max(1000) })

/**
 * One person's swaps, on whatever device they connect from: the explorer's own records, kept to the addresses their
 * wallets hold. The addresses come in the body, never in the link, so no log keeps them.
 */
export async function POST(request: Request) {
  const body = asked.safeParse(await request.json().catch(() => undefined))
  if (!body.success) return Response.json({ error: 'Send the addresses to look for' }, { status: 400 })
  const { crossings, live } = await getLedger()
  // Not read is not the same as no swaps: the list keeps what it already shows and asks again.
  if (!live) return Response.json({ error: 'The records did not answer' }, { status: 503 })
  return Response.json({ swaps: swapsOf(crossings, body.data.addresses) })
}
