import { BCH_OUT_SLIPPAGE_BPS, DEFAULT_SLIPPAGE_BPS } from '@/lib/constants/limits'
import type { Direction, RouteVia } from './types'

const BPS = 10_000n

/**
 * The slippage a swap runs with: the person's own, or Hashi's when they left it on Auto (null). Auto follows the wait:
 * BCH leaving over a bridge sits through Bitcoin Cash blocks first, so it gets more room than anything else.
 */
export function slippageFor(direction: Direction, own: number | null = null): number {
  return own ?? (direction === 'out' ? BCH_OUT_SLIPPAGE_BPS : DEFAULT_SLIPPAGE_BPS)
}

/**
 * The room for a step that is over in seconds inside a swap that may wait an hour: the Cauldron sale ahead of a bridge,
 * or the moment between a price on screen and the quote behind it. A wide setting is for the wait, not for these.
 */
export function momentSlippage(slippageBps: number): number {
  return Math.min(slippageBps, DEFAULT_SLIPPAGE_BPS)
}

/**
 * The review's word on a swap out of Bitcoin Cash whose price moves too far. The bridge was paid in BCH, so BCH is what
 * comes back, whatever was sold for it.
 */
export function comesBackNote(provider: RouteVia, slippageBps: number): string {
  return `If the price moves more than ${slippageBps / 100}% on the way, the swap stops and you get it back as BCH${provider === 'thorchain' ? ', minus the network fee' : ''}.`
}

export function less(amount: bigint, slippageBps: number): bigint {
  return (amount * (BPS - BigInt(slippageBps))) / BPS
}
