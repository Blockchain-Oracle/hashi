import { describe, expect, it } from 'vitest'
import { paymentAddress } from './bitcoin-wallet'

const PAYS = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
const KEEPS = 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr'

describe('paymentAddress', () => {
  it('pays from the payment address, whichever one the wallet names first', () => {
    const both = [{ address: KEEPS }, { address: PAYS }]
    expect(paymentAddress(PAYS, both)).toBe(PAYS)
    expect(paymentAddress(KEEPS, both)).toBe(PAYS)
  })

  it('takes a wallet whose only address is Taproot, and one that has shared nothing yet', () => {
    expect(paymentAddress(KEEPS, [{ address: KEEPS }])).toBe(KEEPS)
    // Reown fills a missing second account with an empty address.
    expect(paymentAddress(KEEPS, [{ address: KEEPS }, { address: '' }])).toBe(KEEPS)
    expect(paymentAddress(KEEPS, [])).toBe(KEEPS)
    expect(paymentAddress(undefined, [])).toBeUndefined()
  })
})
