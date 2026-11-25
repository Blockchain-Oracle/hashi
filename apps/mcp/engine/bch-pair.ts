// WizardConnect pairing held by Hashi's server instead of the card. A chat app's sandbox may refuse WebAssembly,
// which libauth (and so WizardConnect) needs; on the server there is no such limit. The card only shows the QR and
// asks for the status. Sessions are in memory and dropped after 15 minutes.

import { CashAddressType, encodeCashAddress, hash160 } from '@bitauth/libauth'
import { initiateDappRelay } from '@wizardconnect/core'
import { DappConnectionManager } from '@wizardconnect/dapp'

interface Pairing {
  state: 'waiting' | 'paired' | 'ended'
  manager: DappConnectionManager
  wallet?: string
  address?: string
  tokenAddress?: string
  qrUri: string
  uri: string
  started: number
  cleanup: () => void
}

const TTL_MS = 15 * 60_000
/** Codes open at once (each holds a relay connection); a flood can't grow it further. */
const MAX_OPEN = 300
const pairings = new Map<string, Pairing>()

function sweep() {
  for (const [id, p] of pairings) {
    if (Date.now() - p.started > TTL_MS) {
      p.cleanup()
      pairings.delete(id)
    }
  }
}
// Expired codes close on their own, not only when someone asks for a new one.
setInterval(sweep, 60_000).unref()

export function startPairing(iconUrl: string) {
  sweep()
  if (pairings.size >= MAX_OPEN)
    throw new Error('Too many wallets are pairing right now. Try again in a minute.')
  const id = crypto.randomUUID()
  const mgr = new DappConnectionManager('Hashi', iconUrl, { session: false })
  const relay = initiateDappRelay((p) => mgr.updateConnection(p.client, p.status), {})
  mgr.attachRelay(relay)
  const pairing: Pairing = {
    state: 'waiting',
    manager: mgr,
    qrUri: relay.qrUri,
    uri: relay.uri,
    started: Date.now(),
    cleanup: () => {
      void mgr.destroy().finally(() => relay.cleanup())
    },
  }
  mgr.on('walletready', () => {
    const pub = mgr.getPubkey(0, 0n)
    pairing.state = 'paired'
    pairing.wallet = mgr.walletName ?? 'Wallet'
    if (pub) {
      const payload = hash160(pub)
      pairing.address = encodeCashAddress({
        prefix: 'bitcoincash',
        type: CashAddressType.p2pkh,
        payload,
      }).address
      pairing.tokenAddress = encodeCashAddress({
        prefix: 'bitcoincash',
        type: CashAddressType.p2pkhWithTokens,
        payload,
      }).address
    }
  })
  mgr.on('disconnect', () => {
    pairing.state = 'ended'
  })
  pairings.set(id, pairing)
  return { id, qrUri: relay.qrUri, uri: relay.uri }
}

export function pairingStatus(id: string) {
  const p = pairings.get(id)
  if (!p) return { state: 'unknown' as const }
  return {
    state: p.state,
    wallet: p.wallet ?? null,
    address: p.address ?? null,
    tokenAddress: p.tokenAddress ?? null,
  }
}

/**
 * A paired wallet this server can ask to sign (a swap out of Bitcoin Cash): its WizardConnect manager. Its code keeps
 * the pairing alive while a swap uses it.
 */
export function pairedWallet(id: string) {
  const p = pairings.get(id)
  if (p?.state !== 'paired')
    throw new Error('Your Bitcoin Cash wallet is no longer connected. Connect it again.')
  p.started = Date.now()
  return { manager: p.manager, name: p.wallet ?? 'Wallet' }
}
