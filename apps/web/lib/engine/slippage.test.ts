import { describe, expect, it } from 'vitest'
import { comesBackNote, momentSlippage, slippageFor } from './slippage'

describe('slippage', () => {
  it('on Auto, gives BCH leaving over a bridge more room than anything else', () => {
    expect(slippageFor('out')).toBe(300)
    expect(slippageFor('in')).toBe(100)
    expect(slippageFor('local')).toBe(100)
  })

  it("keeps a person's own number everywhere, 1% included", () => {
    expect(slippageFor('out', 100)).toBe(100)
    expect(slippageFor('in', 250)).toBe(250)
  })

  it('never gives a step of seconds the room meant for the wait', () => {
    expect(momentSlippage(300)).toBe(100)
    expect(momentSlippage(50)).toBe(50)
  })

  it('says that a cash-out comes back as BCH', () => {
    expect(comesBackNote('near', 300)).toBe(
      'If the price moves more than 3% on the way, the swap stops and you get it back as BCH.',
    )
    expect(comesBackNote('thorchain', 50)).toContain('0.5% on the way')
    expect(comesBackNote('thorchain', 50)).toContain('minus the network fee')
  })
})
