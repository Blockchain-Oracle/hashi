// The Bitcoin Cash wallet, where the swap lands: WizardConnect, held by Hashi's server (the MCP Apps sandbox has no
// WebAssembly, which libauth needs). The card shows the code and asks the server until the wallet has answered.

import { PAIRING_POLL_MS, PAIRING_TTL_MS } from '../config'
import { callCard, errText, report } from '../host'
import { rememberDestination } from '../memory'
import { flow } from '../state'
import { render } from '../views'

interface PairingStatus {
  state: string
  wallet: string | null
  address: string | null
  tokenAddress: string | null
}

let poll: ReturnType<typeof setInterval> | undefined

/** A new pairing code; `then` runs once a wallet has paired (the review moves on to the paying wallet). */
export async function pairBch(then?: () => void) {
  clearInterval(poll)
  flow.bchPairing = null
  flow.error = ''
  render()
  try {
    const pairing = await callCard<{ id: string; qrUri: string; uri: string }>('bch_pair_start', {})
    flow.bchPairing = pairing
    report('BCH pairing held by Hashi', true)
    render()
    const opened = Date.now()
    poll = setInterval(async () => {
      if (flow.bchPairing?.id !== pairing.id) return clearInterval(poll)
      if (Date.now() - opened > PAIRING_TTL_MS) {
        clearInterval(poll)
        flow.bchPairing = null
        flow.error = 'That code expired. Get a new one.'
        return render()
      }
      try {
        const s = await callCard<PairingStatus>('bch_pair_status', { id: pairing.id })
        if (s.state !== 'paired' || !s.address) return
        clearInterval(poll)
        flow.dest = {
          address: s.address,
          wallet: s.wallet ?? 'Your wallet',
          ...(s.tokenAddress ? { token: s.tokenAddress } : {}),
        }
        flow.bchPairing = null
        // The live pairing: it pays a swap out of Bitcoin Cash (the server asks it to sign).
        flow.bchSession = { id: pairing.id, wallet: flow.dest.wallet ?? 'Your wallet', address: s.address }
        rememberDestination(flow.dest)
        report('BCH wallet paired', true, { wallet: s.wallet })
        render()
        void import('../balances').then((b) => b.refreshBalances())
        then?.()
      } catch {}
    }, PAIRING_POLL_MS)
  } catch (e) {
    flow.error = 'Couldn’t open a pairing code. Try again.'
    report('BCH pairing held by Hashi', false, errText(e))
    render()
  }
}
