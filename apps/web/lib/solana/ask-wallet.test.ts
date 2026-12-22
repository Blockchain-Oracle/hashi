import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WalletSignError } from '@/lib/bch/ask-wallet'
import { askSolana } from './ask-wallet'

/** 17 Dec 2026: a 0.00455 SOL deposit from MetaMask showed "KeyringController - Keyring not found." and stopped. */
const NO_KEYRING = new Error('KeyringController - Keyring not found.')

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('askSolana', () => {
  it('asks again while MetaMask is still putting its Solana account back', async () => {
    const send = vi.fn().mockRejectedValueOnce(NO_KEYRING).mockResolvedValue('signature')
    const asked = askSolana(send, () => {})
    await vi.runAllTimersAsync()
    expect(await asked).toBe('signature')
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('says what to do when it stays that way, and keeps the wallet’s own words for the log', async () => {
    const send = vi.fn().mockRejectedValue(NO_KEYRING)
    const failed = askSolana(send, () => {}).catch((e: unknown) => e)
    await vi.runAllTimersAsync()
    const error = await failed
    expect(error).toBeInstanceOf(WalletSignError)
    expect((error as WalletSignError).message).toMatch(/nothing was sent\. Lock MetaMask, unlock it/i)
    expect((error as WalletSignError).detail).toBe(NO_KEYRING.message)
    expect(send).toHaveBeenCalledTimes(3)
  })

  it.each([
    'User rejected the request.',
    'Transaction cancelled',
    'Failed to fetch',
    'Transaction was not confirmed in 30.00 seconds',
  ])('never asks twice after "%s": it may have gone out', async (words) => {
    const send = vi.fn().mockRejectedValue(new Error(words))
    await expect(askSolana(send, () => {})).rejects.toThrow(words)
    expect(send).toHaveBeenCalledTimes(1)
  })
})
