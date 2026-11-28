import { describe, expect, it } from 'vitest'
import { offeredBelowFloor, RouterError, shortOfFunds } from './cauldron'

describe('offeredBelowFloor', () => {
  it("reads what the trade would give from the Router's min_output refusal", () => {
    const error = new RouterError('slippage', 'user receives 198441, below min_output 999999999')
    expect(offeredBelowFloor(error)).toBe(198441n)
  })

  it('ignores every other error', () => {
    expect(
      offeredBelowFloor(new RouterError('insufficient_funds', 'inputs cannot cover outputs')),
    ).toBeUndefined()
    expect(offeredBelowFloor(new Error('user receives 5'))).toBeUndefined()
  })
})

describe('shortOfFunds', () => {
  it("reads the sats missing from the Router's insufficient_funds refusal (seen live, 28 Nov)", () => {
    const error = new RouterError(
      'insufficient_funds',
      'inputs 41562026780 sats cannot cover outputs 41562022317 + miner fee 4470',
    )
    expect(shortOfFunds(error)).toBe(7n)
  })

  it('ignores every other error', () => {
    expect(shortOfFunds(new RouterError('slippage', 'user receives 5, below min_output 9'))).toBeUndefined()
    expect(shortOfFunds(new RouterError('insufficient_funds', 'inputs cannot cover outputs'))).toBeUndefined()
    expect(shortOfFunds(new Error('inputs 1 sats cannot cover outputs 2 + miner fee 3'))).toBeUndefined()
  })
})
