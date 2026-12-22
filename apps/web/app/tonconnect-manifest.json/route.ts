import { env } from '@/lib/env'

/** Who is asking, for TON wallets: they fetch this themselves and show the name and icon on their connect screen. */
export const dynamic = 'force-static'

export function GET() {
  const site = env.NEXT_PUBLIC_SITE_URL
  return Response.json(
    { url: new URL('/', site).origin, name: 'Hashi', iconUrl: new URL('/icon-512.png', site).href },
    { headers: { 'Access-Control-Allow-Origin': '*' } },
  )
}
