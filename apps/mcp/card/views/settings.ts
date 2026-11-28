// settings-popover.tsx's Send to another address, on a screen of its own: an address on the receiving side, checked
// as it's typed, that the swap lands at instead of the connected wallet. PUSD and MUSD land in the wallet that approves
// their Cauldron trade, so there it says so instead.

import { chainName } from '../assets'
import { direction, flow, pastedReady, payoutReady, stableAsset, state } from '../state'
import { stepHead } from '../ui/controls'
import { esc, frame } from '../ui/html'

export function renderSettings() {
  const out = direction() === 'out'
  const where = out ? chainName(stableAsset().chain) : 'Bitcoin Cash'
  const allowed = out || state.to === 'BCH'
  const value = out ? flow.payoutPasted : flow.pasted
  const ready = out ? payoutReady() : pastedReady()
  const typed = value.trim()

  const body = allowed
    ? `<label class="field"><span>Send to another address</span><input id="${out ? 'pasteStable' : 'pasteBch'}" placeholder="Your connected ${esc(where)} wallet" value="${esc(value)}" autocomplete="off" spellcheck="false"></label>
  <p class="note${typed && !ready ? ' bad' : ''}">${
    typed && !ready
      ? `That doesn't look like a full ${esc(where)} address yet.`
      : ready
        ? `Funds arrive at this ${esc(where)} address, not your wallet.`
        : `Optional. An address on ${esc(where)}; leave it empty to use your wallet.`
  }</p>`
    : `<p class="note">${esc(state.to)} arrives in your connected Bitcoin Cash wallet: that wallet approves the Cauldron swap that turns the bridged BCH into ${esc(state.to)}.</p>`

  frame(
    `${stepHead('main', 'Swap settings')}
  <div class="form">${body}</div>
  <div class="actions"><button class="btn xl secondary" data-view="main">Done</button></div>`,
    { live: false },
  )
}
