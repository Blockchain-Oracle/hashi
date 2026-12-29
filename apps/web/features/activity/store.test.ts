import type { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/engine/swap', async (real) => ({
  ...(await real<typeof import('@/lib/engine/swap')>()),
  loadSwap: vi.fn(),
  saveSwap: vi.fn(),
}))

import { loadSwap, type SwapRecord, saveSwap } from '@/lib/engine/swap'
import { persistStep } from './store'

const swap = (status: SwapRecord['status']) =>
  ({ id: 'one', direction: 'in', status, updatedAt: 1 }) as SwapRecord
const shown = vi.fn()
const client = { setQueryData: shown, invalidateQueries: vi.fn() } as unknown as QueryClient

beforeEach(() => vi.clearAllMocks())

describe('a payment found by a page that waited for its wallet', () => {
  it.each(['bridging', 'bch-arrived', 'completed'] as const)(
    'does not put back a swap another tab already took to %s',
    async (status) => {
      vi.mocked(loadSwap).mockResolvedValue(swap(status))
      await persistStep(client, swap('deposit-sent'))
      expect(saveSwap).not.toHaveBeenCalled()
      expect(shown).toHaveBeenCalledWith(['swaps', 'one'], swap(status))
    },
  )

  it.each(['quoted', 'expired'] as const)('is saved over a swap still %s', async (status) => {
    vi.mocked(loadSwap).mockResolvedValue(swap(status))
    await persistStep(client, swap('deposit-sent'))
    expect(saveSwap).toHaveBeenCalledWith(swap('deposit-sent'))
  })

  it('does not put back a swap found paid when its wallet then says no', async () => {
    vi.mocked(loadSwap).mockResolvedValue(swap('deposit-sent'))
    await persistStep(client, swap('quoted'))
    expect(saveSwap).not.toHaveBeenCalled()
  })

  it('saves every other step as it is', async () => {
    vi.mocked(loadSwap).mockResolvedValue(swap('bch-arrived'))
    await persistStep(client, swap('completed'))
    expect(saveSwap).toHaveBeenCalledWith(swap('completed'))
  })
})
