import { describe, expect, it } from 'vitest'
import { OUTSIDE_COINS, type OutsideCoin } from '@/lib/constants/assets'
import { paymentLink } from './pay-link'

function coin(symbol: string, chain: string): OutsideCoin {
  return OUTSIDE_COINS.find((c) => c.symbol === symbol && c.chain === chain) as OutsideCoin
}

describe('payment codes', () => {
  it('asks an EVM wallet for the token on its own network, in base units', () => {
    const usdc = coin('USDC', 'base')
    expect(paymentLink(usdc, '0xTo', 1_500_000n)).toBe(
      `ethereum:${usdc.address}@8453/transfer?address=0xTo&uint256=1500000`,
    )
  })

  it("asks for the network's own coin by value, never as a token", () => {
    expect(paymentLink(coin('ETH', 'base'), '0xTo', 10n ** 16n)).toBe(
      'ethereum:0xTo@8453?value=10000000000000000',
    )
  })

  it('counts BNB Chain dollars in 18 decimals', () => {
    expect(paymentLink(coin('USDT', 'bsc'), '0xTo', 5n * 10n ** 18n)).toContain('@56/transfer')
    expect(paymentLink(coin('USDT', 'bsc'), '0xTo', 5n * 10n ** 18n)).toContain('uint256=5000000000000000000')
  })

  it('writes the amount in coins for Solana and Bitcoin, and in base units for TON', () => {
    const usdc = coin('USDC', 'solana')
    expect(paymentLink(usdc, 'To', 1_500_000n)).toBe(`solana:To?amount=1.5&spl-token=${usdc.address}`)
    expect(paymentLink(coin('SOL', 'solana'), 'To', 250_000_000n)).toBe('solana:To?amount=0.25')
    expect(paymentLink(coin('BTC', 'bitcoin'), 'To', 12_345n)).toBe('bitcoin:To?amount=0.00012345')
    expect(paymentLink(coin('GRAM', 'ton'), 'To', 2_000_000_000n)).toBe('ton://transfer/To?amount=2000000000')
  })

  it('gives the bare address where no wallet reads a request (Tron)', () => {
    expect(paymentLink(coin('USDT', 'tron'), 'To', 1n)).toBe('To')
  })
})
