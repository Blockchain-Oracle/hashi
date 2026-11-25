// Connecting a wallet, on a screen of its own and laid out like the deposit screen (send-panel.tsx): the code to
// scan in Hashi's QR, the wallets that read it, and the same link for a wallet on this device.

import { BCH_WALLETS, chainName } from '../assets'
import { logo } from '../config'
import { ICONS } from '../icons'
import { backFrom, direction, flow, session, stableAsset } from '../state'
import { stepHead } from '../ui/controls'
import { esc, frame, spinner } from '../ui/html'
import { brandQr } from '../ui/qr'

const EVM_WALLETS = ['metamask.svg', 'rainbow.svg', 'trust.svg', 'coinbase.svg', 'walletconnect.svg']

export function renderConnect(kind: 'bch' | 'evm') {
  const value = kind === 'bch' ? flow.bchPairing?.qrUri : (flow.evmQr ?? undefined)
  const out = (session.swap?.direction ?? direction()) === 'out'
  const chain = chainName(
    session.swap ? (out ? session.swap.receive.chain : session.swap.pay.chain) : stableAsset().chain,
  )
  // Into Bitcoin Cash the Bitcoin Cash wallet is where it lands (step 1) and the stablecoin wallet pays (step 2);
  // out of it, the stablecoin wallet is where it lands (step 1) and the Bitcoin Cash wallet pays (step 2).
  const head =
    kind === 'bch'
      ? stepHead(
          backFrom('connect-bch'),
          out ? 'Pay from your Bitcoin Cash wallet' : 'Connect your Bitcoin Cash wallet',
          'Scan with Selene, Paytaca, Cashonize or Electron Cash.',
          out ? 2 : 1,
        )
      : stepHead(
          backFrom('connect-evm'),
          out ? `Connect the ${chain} wallet that receives` : `Connect your ${chain} wallet`,
          'Scan with MetaMask, Rainbow, Trust or any WalletConnect wallet.',
          session.swap ? undefined : out ? 1 : 2,
        )
  const logos = (kind === 'bch' ? BCH_WALLETS.map((w) => w.icon) : EVM_WALLETS)
    .map((name) => `<img src="${logo(name)}" alt="">`)
    .join('')
  const ids = kind === 'bch' ? { open: 'openBch', copy: 'copyBch' } : { open: 'openEvm', copy: 'copyEvm' }
  const copied = flow.copied === kind
  // No code and a reason (it expired, or the wallet said no): a new code is one tap, where the code was.
  const stuck = !value && Boolean(flow.error) && (kind === 'bch' ? !flow.bchPairing : !flow.evmPairing)
  const code = value
    ? brandQr(value, kind === 'bch' ? 'Pair a Bitcoin Cash wallet' : 'Connect your wallet')
    : stuck
      ? `<button class="qrwait again" id="${kind === 'bch' ? 'newBchCode' : 'newEvmCode'}">${ICONS.refresh}<span>New code</span></button>`
      : `<span class="qrwait">${spinner}</span>`

  frame(
    `${head}
  <div class="sendp">
    <span class="wallet-row">${logos}</span>
    <div class="qrbox">${code}</div>
    <div class="sp-btns even"><button class="pb ink" id="${ids.open}" ${value ? '' : 'disabled'}>${ICONS.link}Open wallet app</button>
      <button class="pb soft sans" id="${ids.copy}" ${value ? '' : 'disabled'}>${copied ? ICONS.tick : ICONS.copy}${copied ? 'Copied' : 'Copy link'}</button></div>
    <div class="watching">${flow.error ? `<span class="err">${esc(flow.error)}</span>` : `<span class="ping" aria-hidden="true"><i></i><i></i></span>Waiting for your wallet`}</div>
  </div>`,
    { live: false },
  )
}
