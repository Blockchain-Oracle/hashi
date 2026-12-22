import { Address, beginCell, Cell, toNano } from '@ton/core'
import { describe, expect, it } from 'vitest'
import { tonAddress } from '@/lib/address'
import { gramPayment, tokenPayment } from './payment'

/** TON's own library, used only here: the bytes Hashi writes must be the ones it writes. */
const from = Address.parse('EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs')
const owner = new Address(0, Buffer.alloc(32, 7))
const to = new Address(0, Buffer.alloc(32, 0xab))

describe('TON payments', () => {
  it.each([1n, 255n, 256n, 5_000_000n, 123_456_789_012n])(
    'writes the token transfer @ton/core writes: %s',
    (amount) => {
      const message = tokenPayment({
        from: from.toString(),
        owner: owner.toString({ bounceable: false }),
        to: to.toRawString(),
        amount,
        queryId: 1797920622000n,
      })
      const body = beginCell()
        .storeUint(0x0f8a7ea5, 32)
        .storeUint(1797920622000n, 64)
        .storeCoins(amount)
        .storeAddress(to)
        .storeAddress(owner)
        .storeBit(0)
        .storeCoins(1n)
        .storeBit(0)
        .endCell()
      expect(message.payload).toBe(body.toBoc().toString('base64'))
      expect(Cell.fromBase64(message.payload as string).equals(body)).toBe(true)
      expect(message.address).toBe(from.toString())
      expect(message.amount).toBe(toNano('0.05').toString())
    },
  )

  it('pays GRAM to the form that never bounces', () => {
    const message = gramPayment(to.toString({ bounceable: true }), 5n)
    expect(message).toEqual({ address: to.toString({ bounceable: false }), amount: '5' })
    expect(tonAddress(to.toRawString())).toBe(message.address)
  })

  it('refuses a testnet address', () => {
    expect(() => gramPayment(to.toString({ testOnly: true }), 5n)).toThrow()
  })
})
