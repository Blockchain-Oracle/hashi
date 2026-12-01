import { sponsorStatus } from '@/lib/bch/sponsor/wallet.server'

/**
 * For the uptime watch: 200 while Hashi's Bitcoin Cash fee wallet holds enough, 503 when it runs low, so a top-up
 * is asked for on Telegram before swaps start paying their own fees again. After December it always answers 200.
 */
export async function GET() {
  const status = await sponsorStatus()
  const ok = !status.enabled || (status.funded && !status.low)
  return Response.json(
    {
      ok,
      address: status.address,
      balanceSats: status.balanceSats,
      ...(ok ? {} : { problem: status.funded ? 'running low' : 'empty or out of budget' }),
    },
    { status: ok ? 200 : 503, headers: { 'cache-control': 'no-store' } },
  )
}
