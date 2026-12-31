const KEY = 'hashi_slippage'
/** Until 2026-12-31 every visit saved a number here, and 100 was Auto: only another number was somebody's choice. */
const OLD_KEY = 'hashi_slippage_bps'
const OLD_AUTO = '100'
export const MAX_SLIPPAGE_BPS = 5000

/** The slippage the person set themselves on an earlier visit (100 = 1%); null for Auto. */
export function storedSlippage(storage: Pick<Storage, 'getItem'>): number | null {
  const old = storage.getItem(OLD_KEY)
  const value = Number(storage.getItem(KEY) ?? (old === OLD_AUTO ? null : old))
  return Number.isInteger(value) && value > 0 && value <= MAX_SLIPPAGE_BPS ? value : null
}

export function storeSlippage(storage: Pick<Storage, 'setItem'>, bps: number | null): void {
  storage.setItem(KEY, bps === null ? 'auto' : String(bps))
}
