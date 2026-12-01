'use client'

import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { BCH_GAS_ON_US } from '@/lib/constants/features'

const sponsorSchema = z.object({ enabled: z.boolean(), funded: z.boolean() })

/**
 * Gas on us, Bitcoin Cash side: whether Hashi's fee wallet can pay the network fee of what the Bitcoin Cash wallet
 * signs right now (set up, holding enough, within today's budget, still December).
 */
export function useSponsor() {
  return useQuery({
    queryKey: ['sponsor'],
    queryFn: async () => sponsorSchema.parse(await (await fetch('/api/sponsor')).json()),
    staleTime: 60_000,
    enabled: BCH_GAS_ON_US,
  })
}
