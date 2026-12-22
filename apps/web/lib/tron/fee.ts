import { TRON_TRANSFER_BYTES, TRON_USDT_ENERGY } from '@/lib/constants/fees'
import type { ProviderId } from '@/lib/engine/types'
import type { TronPrices } from './node'

/** A THORChain memo's length on Tron (89 or 90 characters on live quotes, 2026-12-22). */
const MEMO_BYTES = 92n

/**
 * What a payment into a bridge burns, in sun. NEAR Intents hands out a fresh address, which costs more to pay the first
 * time; THORChain's vault is in use but needs a memo. Energy and bandwidth the account already has are free.
 */
export function tronFee(
  provider: ProviderId,
  token: boolean,
  prices: TronPrices,
  allowance: { energy: bigint; bytes: bigint } = { energy: 0n, bytes: 0n },
): bigint {
  const memo = provider === 'thorchain'
  const fresh = provider === 'near'
  const bytes = (token ? TRON_TRANSFER_BYTES.token : TRON_TRANSFER_BYTES.coin) + (memo ? MEMO_BYTES : 0n)
  const energy = token ? (fresh ? TRON_USDT_ENERGY.fresh : TRON_USDT_ENERGY.used) : 0n
  const missing = energy > allowance.energy ? energy - allowance.energy : 0n
  return (
    missing * prices.energy +
    (allowance.bytes >= bytes ? 0n : bytes * prices.byte) +
    (memo ? prices.memo : 0n) +
    (fresh && !token ? prices.account : 0n)
  )
}
