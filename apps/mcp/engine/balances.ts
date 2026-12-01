// What the paired Bitcoin Cash wallet holds, for the card's balance and Max: its plain BCH and its PUSD and MUSD, read
// the way hashi.cash reads them (one coin scan, lib/bch/wallet.ts; summed by lib/bch/funding.ts). A scan asks Electrum
// about every address the wallet uses, so one pairing's scans are shared and kept briefly, and only a few run at once.

import { totals } from '../../web/lib/bch/funding'
import { maxPayment } from '../../web/lib/bch/tx'
import { scanWallet } from '../../web/lib/bch/wallet'
import { BCH_ASSETS } from '../../web/lib/constants/assets'
import { pairedWallet } from './bch-pair'
import { sponsorFunded } from './site'

/** A pairing's last read answers again for this long (the card asks every 15 s while it shows a price). */
const KEEP_MS = 10_000
/** Wallet scans running at once, across every card. */
const MAX_SCANS = 4

type Balances = { BCH: string; PUSD: string; MUSD: string; BCHMax: string }
const recent = new Map<string, { at: number; value: Promise<Balances> }>()
let scanning = 0

async function scan(pairingId: string): Promise<Balances> {
  const [{ utxos }, hashiPays] = await Promise.all([
    scanWallet(pairedWallet(pairingId).manager),
    sponsorFunded(),
  ])
  const sum = totals(utxos)
  const token = (id: 'PUSD' | 'MUSD') => (sum.tokens.get(BCH_ASSETS[id].category) ?? 0n).toString()
  return {
    BCH: sum.sats.toString(),
    PUSD: token('PUSD'),
    MUSD: token('MUSD'),
    // Gas on us: Hashi pays the send's network fee, so every sat of plain BCH can go.
    BCHMax: (hashiPays ? sum.sats : maxPayment(utxos)).toString(),
  }
}

/**
 * Base units (sats for BCH, cents for PUSD and MUSD), as strings for the card, and `BCHMax`: the most a BCH payment
 * to a bridge can send once its network fee is paid, which grows with every coin it spends (lib/bch/tx.ts); all of it
 * while Hashi pays that fee.
 */
export function bchBalances(pairingId: string): Promise<Balances> {
  const now = Date.now()
  for (const [id, entry] of recent) if (now - entry.at > KEEP_MS) recent.delete(id)
  const kept = recent.get(pairingId)
  if (kept) return kept.value
  pairedWallet(pairingId) // an unknown or unpaired id is refused before anything is read
  if (scanning >= MAX_SCANS) throw new Error('Hashi is reading other wallets. Try again in a moment.')
  scanning++
  const value = scan(pairingId).finally(() => {
    scanning--
  })
  recent.set(pairingId, { at: now, value })
  value.catch(() => recent.delete(pairingId))
  return value
}
