import { describe, expect, it } from 'vitest'
import { storedSlippage, storeSlippage } from './slippage-store'

function browser(saved: Record<string, string> = {}) {
  const values = new Map(Object.entries(saved))
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  }
}

describe('the slippage a browser remembers', () => {
  it('is Auto on a first visit', () => {
    expect(storedSlippage(browser())).toBeNull()
  })

  it('reads the 100 that every earlier visit saved as Auto, not as a chosen 1%', () => {
    expect(storedSlippage(browser({ hashi_slippage_bps: '100' }))).toBeNull()
  })

  it('keeps a number somebody did choose before', () => {
    expect(storedSlippage(browser({ hashi_slippage_bps: '50' }))).toBe(50)
  })

  it('tells a chosen 1% from Auto from now on, whatever the old entry says', () => {
    const storage = browser({ hashi_slippage_bps: '200' })
    storeSlippage(storage, 100)
    expect(storedSlippage(storage)).toBe(100)
    storeSlippage(storage, null)
    expect(storedSlippage(storage)).toBeNull()
  })

  it('ignores what is not a slippage', () => {
    expect(storedSlippage(browser({ hashi_slippage: '9000' }))).toBeNull()
    expect(storedSlippage(browser({ hashi_slippage: 'x' }))).toBeNull()
  })
})
