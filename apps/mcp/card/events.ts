// What the person does on the card: typing an amount, an address or a search, and every button. Buttons say what
// they do in data attributes (data-view, data-route, data-pick, data-pickchain, data-choose, data-copy, data-href)
// or by id.

import {
  chooseDestination,
  choosePayer,
  confirmPaste,
  confirmRefund,
  connectPayingWallet,
  newBchCode,
  newEvmCode,
  openApproval,
  reconnectPayingBchWallet,
} from './approval'
import { maxText, refreshBalances } from './balances'
import { COPIED_MS, DOCS_ROUTES } from './config'
import { errText, openLink, report } from './host'
import { flipPair, pickAsset } from './pair'
import { requote } from './quotes'
import { flow, pastedReady, payoutReady, refundReady, session, state, type View } from './state'
import {
  acceptNewPrice,
  cancelCurrentSwap,
  payAgain,
  payFromBch,
  payFromWallet,
  showSwap,
  startSwap,
} from './swap'
import { fitAmount } from './ui/fit'
import { amountClass } from './ui/html'
import { render } from './views'

async function copy(text: string | undefined, key: string) {
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    flow.copied = key
    render()
    setTimeout(() => {
      flow.copied = ''
      render()
    }, COPIED_MS)
  } catch (e) {
    report('copy', false, errText(e))
  }
}

function newSwap() {
  flow.confirmCancel = false
  flow.maybeSent = false
  session.swap = null
  session.missing = false
  flow.busy = ''
  flow.error = ''
  state.view = 'main'
  requote(0, true)
}

/** Opens a side's token picker, its search and filter cleared. */
const openPicker = (side: 'pay' | 'receive') => () => {
  state.pickQuery = ''
  state.pickChain = ''
  state.view = side
  render()
}

/** The answers on the approval's question screens (data-choose="step:answer"). */
const CHOICES: Record<string, () => unknown> = {
  'dest:wallet': () => chooseDestination('wallet'),
  'dest:paste': () => chooseDestination('paste'),
  'dest:known': () => chooseDestination('known'),
  'pay:wallet': () => choosePayer('wallet'),
  'pay:send': () => choosePayer('send'),
  'pay:known': () => choosePayer('known'),
}

/** Buttons named by id. */
const ACTIONS: Record<string, () => unknown> = {
  payPill: openPicker('pay'),
  recvPill: openPicker('receive'),
  flip: () => {
    flipPair()
    requote(0, true)
    void refreshBalances()
  },
  max: () => {
    const text = maxText()
    if (!text) return
    state.amount = text
    requote(0, true)
  },
  how: () => openLink(DOCS_ROUTES, 'docs: how routes are ranked'),
  go: openApproval,
  resume: () => session.resumable && showSwap(session.resumable),
  continuePaste: confirmPaste,
  newBchCode,
  newEvmCode,
  continueRefund: confirmRefund,
  openBch: () => openLink(flow.bchPairing?.uri, 'BCH wallet app'),
  openEvm: () => openLink(flow.evmQr ?? undefined, 'EVM wallet app'),
  copyBch: () => copy(flow.bchPairing?.uri, 'bch'),
  copyEvm: () => copy(flow.evmQr ?? undefined, 'evm'),
  gasless: () => {
    flow.gasless = !flow.gasless
    render()
  },
  start: startSwap,
  payWallet: connectPayingWallet,
  retry: () => {
    flow.error = ''
    return payFromWallet()
  },
  payAgain,
  retryBch: () => payFromBch(),
  payBchWallet: reconnectPayingBchWallet,
  acceptPrice: acceptNewPrice,
  again: newSwap,
  askCancel: () => {
    flow.confirmCancel = true
    render()
  },
  keepSwap: () => {
    flow.confirmCancel = false
    render()
  },
  cancelSwap: cancelCurrentSwap,
}

function onClick(e: Event) {
  const t = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null
  if (!t || t.disabled) return
  const { view, pick, pickchain, route, choose, copy: text, key, href } = t.dataset
  if (view) {
    state.view = view as View
    flow.error = ''
    return render()
  }
  if (pick && key) {
    pickAsset(pick as 'pay' | 'receive', key)
    state.view = 'main'
    void refreshBalances()
    return requote(0, true)
  }
  if (pickchain !== undefined) {
    state.pickChain = pickchain === state.pickChain ? '' : pickchain
    return render()
  }
  if (route) {
    state.selected = route as 'near' | 'thorchain'
    return render()
  }
  if (choose) return CHOICES[choose]?.()
  if (text) return copy(text, key ?? 'address')
  if (href) return openLink(href, 'transaction')
  ACTIONS[t.id]?.()
}

/** The address fields' Continue buttons follow what's typed, without redrawing the field. */
const FIELDS: Record<string, { set: (value: string) => void; ready: () => boolean; button: string }> = {
  pasteBch: { set: (v) => (flow.pasted = v), ready: pastedReady, button: 'continuePaste' },
  pasteStable: { set: (v) => (flow.payoutPasted = v), ready: payoutReady, button: 'continuePaste' },
  refund: { set: (v) => (flow.refund = v), ready: refundReady, button: 'continueRefund' },
}

function onInput(e: Event) {
  const input = e.target as HTMLInputElement
  if (input.id === 'pickSearch') {
    state.pickQuery = input.value
    return render()
  }
  const field = FIELDS[input.id]
  if (field) {
    field.set(input.value.trim())
    const button = document.getElementById(field.button)
    if (button instanceof HTMLButtonElement) button.disabled = !field.ready()
    return
  }
  if (input.id !== 'amount') return
  const clean = input.value.replace(',', '.').replace(/[^0-9.]/g, '')
  if (clean !== input.value) input.value = clean
  input.className = `amount text-amount ${amountClass(clean)}`
  fitAmount(input)
  if (Number(clean) > 0) {
    state.amount = clean
    requote(450, false)
  }
}

/** Enter in an address field is its Continue; in the picker's search, it picks the first match. */
function onKey(e: KeyboardEvent) {
  if (e.key !== 'Enter') return
  const id = (e.target as HTMLElement).id
  if (id === 'pasteBch' || id === 'pasteStable') confirmPaste()
  if (id === 'refund') confirmRefund()
  if (id === 'pickSearch') (document.querySelector('.list .opt') as HTMLButtonElement | null)?.click()
}

export function wireEvents(root: HTMLElement) {
  root.addEventListener('input', onInput)
  root.addEventListener('keydown', onKey)
  root.addEventListener('click', onClick)
}
