import { formatUnits } from 'viem'

const FIGURES = 6

/** A base-unit amount as a readable number, trimmed to `maxFraction` decimals (never rounding up). */
export function formatAmount(base: bigint, decimals: number, maxFraction = 6): string {
  const [whole = '0', fraction = ''] = formatUnits(base, decimals).split('.')
  const trimmed = fraction.slice(0, maxFraction).replace(/0+$/, '')
  const grouped = Number(whole).toLocaleString('en-US')
  return trimmed ? `${grouped}.${trimmed}` : grouped
}

/**
 * An amount in about six figures, the most that reads at a glance and fits beside a coin on a phone: 2,233.77, 49.2628,
 * 0.947857, 0.00401006. Cut, never rounded up, so it never promises more than arrives; `max` is the coin's own limit.
 */
export function formatShort(base: bigint, decimals: number, max: number): string {
  return formatAmount(base, decimals, shortPlaces(Number(formatUnits(base, decimals)), max))
}

/** The decimals `formatShort` keeps for a value. */
export function shortPlaces(value: number, max: number): number {
  if (value <= 0) return Math.min(max, 2)
  const whole = Math.floor(Math.log10(value)) + 1
  return Math.min(max, Math.max(2, FIGURES - whole))
}

/** A number written out in full, as an amount is typed: 0.0000005, never 5e-7. */
export function plainNumber(value: number): string {
  return value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 18 })
}

/** "~45 s", "~3 min", "~1 h 10 min". */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return `~${Math.max(1, Math.round(seconds))} s`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `~${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `~${hours} h ${rest} min` : `~${hours} h`
}

export function formatUsd(value: number): string {
  return value.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })
}

/** `0x778e…40e2`, `qz3k…8f2a` (the `bitcoincash:` prefix dropped), `9WzD…AWWM`. */
export function shortAddress(address: string, head = 4, tail = 4): string {
  const bare = address.includes(':') ? (address.split(':')[1] ?? address) : address
  const start = bare.startsWith('0x') ? head + 2 : head
  return bare.length <= start + tail + 1 ? bare : `${bare.slice(0, start)}…${bare.slice(-tail)}`
}

/** Decimals that show about a cent: fewer for cheap coins, more for dear ones. */
const DISPLAY_DECIMALS: Record<string, number> = {
  BCH: 8,
  BTC: 8,
  ETH: 6,
  BNB: 5,
  SOL: 5,
  AVAX: 4,
  GRAM: 3,
  POL: 2,
  TRX: 2,
  PUSD: 2,
  MUSD: 2,
}

/** How many decimals an amount of this asset is shown with: whole cents for BCH's dollars, sats for BCH. */
export function displayDecimals(symbol: string): number {
  return DISPLAY_DECIMALS[symbol] ?? 4
}

/**
 * A bridge's minimum, rounded up to the precision the asset is shown in, so the amount on screen is the amount
 * that gets typed, and it is never a hair under the real minimum (0.812345 USDC shows, and fills in, as 0.8124).
 */
export function minimumToShow(minimum: bigint, decimals: number, symbol: string): bigint {
  const dropped = decimals - displayDecimals(symbol)
  if (dropped <= 0) return minimum
  const unit = 10n ** BigInt(dropped)
  return ((minimum + unit - 1n) / unit) * unit
}

/** Digits and one decimal point; a leading "." becomes "0.". */
export function cleanAmount(text: string): string {
  const normalized = text.replace(',', '.').replace(/[^0-9.]/g, '')
  const [whole = '', ...rest] = normalized.split('.')
  const value = rest.length ? `${whole}.${rest.join('')}` : whole
  return value.startsWith('.') ? `0${value}` : value
}
