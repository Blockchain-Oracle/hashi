'use client'

import { ResumeBanner } from '@/features/activity/resume-banner'
import { SwapCard } from './swap-card'

/** The swap screen's client root: the card, and above it the swap that still needs something or is on its way. */
export function SwapScreen({ initialQuery }: { initialQuery: string }) {
  return (
    <div className="flex w-full flex-col items-center gap-4">
      <ResumeBanner />
      <SwapCard initialQuery={initialQuery} />
    </div>
  )
}
