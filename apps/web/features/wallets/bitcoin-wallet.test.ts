import type { BitcoinConnector } from '@reown/appkit-adapter-bitcoin'
import { describe, expect, it, vi } from 'vitest'
import { bitcoinSide, followAccount, paymentAddress } from './bitcoin-wallet'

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

describe('a wallet like UniSat', () => {
  const wallet = (changes = {}) => ({
    getAccounts: async () => [PAYS],
    getChain: async () => ({ enum: 'BITCOIN_MAINNET' }),
    sendBitcoin: vi.fn(async () => 'txid'),
    ...changes,
  })
  const pay = async (inside: ReturnType<typeof wallet>) => {
    const side = bitcoinSide({ id: 'unisat', wallet: inside } as unknown as BitcoinConnector, PAYS, 'UniSat')
    if (!('send' in side)) throw new Error('it sends by itself')
    await side.ready?.()
    return side.send({ token: null, to: PAYS, amount: 1_000n, until: 0 })
  }

  it('is asked, in sats, when it is on the right account and on Bitcoin', async () => {
    const inside = wallet()
    expect(await pay(inside)).toBe('txid')
    expect(inside.sendBitcoin).toHaveBeenCalledWith(PAYS, 1_000)
    // Wallets that copy UniSat do not all copy `getChain`.
    expect(await pay(wallet({ getChain: undefined, getNetwork: async () => 'livenet' }))).toBe('txid')
  })

  it.each([
    ['another account', { getAccounts: async () => [KEEPS] }],
    ['is locked', { getAccounts: async () => [] }],
    ['another network', { getChain: async () => ({ enum: 'FRACTAL_BITCOIN_MAINNET' }) }],
    ['another network', { getChain: undefined, getNetwork: async () => 'testnet' }],
    ['did not answer', { getChain: () => Promise.reject(new Error('busy')) }],
  ])('is never asked otherwise: %s', async (words, changes) => {
    const inside = wallet(changes)
    // `refused`: nothing can have gone out, so the swap is not left waiting for a payment.
    await expect(pay(inside)).rejects.toMatchObject({
      problem: 'refused',
      message: expect.stringContaining(words),
    })
    expect(inside.sendBitcoin).not.toHaveBeenCalled()
  })

  it('has its switched account passed on, and a lock ignored', () => {
    let tell: (accounts: unknown) => void = () => {}
    const emit = vi.fn()
    const on = (_: string, listener: typeof tell) => {
      tell = listener
    }
    followAccount({ id: 'unisat', wallet: { on }, emit } as unknown as BitcoinConnector)
    tell([PAYS])
    tell([])
    tell({ address: KEEPS })
    expect(emit.mock.calls).toEqual([['accountsChanged', [PAYS]]])
  })
})

it('refuses a phone wallet that would pay from another address than the one in the review', async () => {
  const provider = { id: 'walletConnect' } as unknown as BitcoinConnector
  const ready = async (shown: string) => {
    const side = bitcoinSide(provider, PAYS, 'Xverse', shown)
    if (!('send' in side)) throw new Error('it sends by itself')
    await side.ready?.()
  }
  await expect(ready(KEEPS)).rejects.toMatchObject({ problem: 'refused' })
  await expect(ready(PAYS)).resolves.toBeUndefined()
})
