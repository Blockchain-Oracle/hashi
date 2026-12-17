import { describe, expect, it } from 'vitest'
import { bitcoinAddress, tonAddress, tronAddress } from './address'

/** Vectors from BIP 173 and BIP 350, and public contracts on Tron and TON. A typo must never reach a quote. */

/** The same text with its middle letter changed. */
function typo(text: string) {
  const at = Math.floor(text.length / 2)
  return `${text.slice(0, at)}${text[at] === 'q' ? 'p' : 'q'}${text.slice(at + 1)}`
}

describe('addresses on the networks Hashi only pays', () => {
  it.each([
    '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa',
    '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy',
    'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4',
    'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0',
  ])('reads the Bitcoin address %s and refuses a typo in it', (address) => {
    expect(bitcoinAddress(address)).toBe(address)
    expect(bitcoinAddress(typo(address))).toBeUndefined()
  })

  it('refuses a Bitcoin testnet address and a taproot address with the older checksum', () => {
    expect(bitcoinAddress('tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx')).toBeUndefined()
    expect(bitcoinAddress('bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqh2y7hd')).toBeUndefined()
  })

  it('reads a Tron address and refuses a typo in it', () => {
    const address = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
    expect(tronAddress(address)).toBe(address)
    expect(tronAddress(typo(address))).toBeUndefined()
  })

  it('pays a TON account in the form that never bounces, whichever form was pasted', () => {
    const bounceable = 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs'
    const raw = '0:b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe'
    const paid = tonAddress(bounceable)
    expect(paid).toMatch(/^UQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_/)
    expect(tonAddress(raw)).toBe(paid)
    expect(tonAddress(paid as string)).toBe(paid)
    expect(tonAddress(typo(bounceable))).toBeUndefined()
  })
})
