// What the person does on the card: typing an amount, an address or a search, and every button. Buttons say what
// they do in data attributes (data-view, data-route, data-use, data-pick, data-pickchain, data-fold, data-switch,
// data-copy, data-href) or by id.

import { cleanAmount } from '../../web/lib/format'
import {
  connectBchWallet,
  connectEvmWallet,
  connectPayingWallet,
  go,
  newBchCode,
  newEvmCode,
  openReview,
  reconnectPayingBchWallet,
  setPayBy,
  setReceiveBy,
} from './approval'
import { refreshBalances } from './balances'
import { COPIED_MS, DOCS_ROUTES } from './config'
import { errText, openLink, report } from './host'
import { flipPair, pickAsset } from './pair'
import { requote, stopQuotes } from './quotes'
import { flow, needsGasless, selectedRoute, session, state, type View } from './state'
import {
  acceptNewPrice,
  cancelCurrentSwap,
  payAgain,
  payFromBch,
  payFromWallet,
  showSwap,
  startSwap,
} from './swap'
import { render } from './views'
import { openedFor } from './views/picker'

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

/** Opens a side's coin list, its search and network cleared. */
const openPicker = (side: 'pay' | 'receive') => () => {
  state.pickQuery = ''
  state.pickChain = ''
  state.pickFolds = openedFor(side)
  state.view = side
  render()
}

/** pay-by.tsx's switches (data-switch="payby:send"). Sending it yourself can't go through THORChain (a router call). */
const SWITCHES: Record<string, () => unknown> = {
  'payby:wallet': () => setPayBy('wallet'),
  'payby:send': () => {
    const near = state.quote?.routes.find((r) => r.provider === 'near')
    if (selectedRoute()?.provider === 'thorchain' && near) state.selected = 'near'
    setPayBy('send')
  },
  'receiveby:wallet': () => setReceiveBy('wallet'),
  'receiveby:paste': () => setReceiveBy('paste'),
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
  everyCoin: () => {
    state.pickQuery = ''
    state.pickChain = ''
    render()
  },
  how: () => openLink(DOCS_ROUTES, 'docs: how routes are ranked'),
  settings: () => go('settings'),
  review: openReview,
  connectEvm: connectEvmWallet,
  connectBch: connectBchWallet,
  resume: () => session.resumable && showSwap(session.resumable),
  newBchCode,
  newEvmCode,
  openBch: () => openLink(flow.bchPairing?.uri, 'BCH wallet app'),
  openEvm: () => openLink(flow.evmQr ?? undefined, 'EVM wallet app'),
  copyBch: () => copy(flow.bchPairing?.uri, 'bch'),
  copyEvm: () => copy(flow.evmQr ?? undefined, 'evm'),
  gasless: () => {
    if (needsGasless()) return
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

/** Opens or closes a part of the coin list in place, so it slides and the list stays where it was scrolled. */
function toggleFold(button: HTMLButtonElement, id: string) {
  const open = !state.pickFolds.has(id)
  if (open) state.pickFolds.add(id)
  else state.pickFolds.delete(id)
  button.setAttribute('aria-expanded', String(open))
  const part = button.nextElementSibling ?? button.parentElement?.nextElementSibling
  part?.classList.toggle('open', open)
}

function onClick(e: Event) {
  const t = (e.target as HTMLElement).closest('button') as HTMLButtonElement | null
  if (!t || t.disabled) return
  const { view, pick, pickchain, fold, use, route, switch: choice, copy: text, key, href } = t.dataset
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
  if (fold) return toggleFold(t, fold)
  if (pickchain !== undefined) {
    state.pickChain = pickchain === state.pickChain ? '' : pickchain
    state.pickFolds.delete('networks')
    return render()
  }
  if (use) {
    Object.assign(state, { amount: use, dollars: null })
    return requote(0, true)
  }
  if (route) {
    state.selected = route as 'near' | 'thorchain'
    return render()
  }
  if (choice) return SWITCHES[choice]?.()
  if (text) return copy(text, key ?? 'address')
  if (href) return openLink(href, 'transaction')
  ACTIONS[t.id]?.()
}

/**
 * The address fields: the swap's button (and where it lands) follow what's typed; the redraw keeps the field focused.
 * An address typed for the coin's network, here or in settings, means it goes to that address (pay-by.tsx).
 */
const FIELDS: Record<string, (value: string) => void> = {
  pasteBch: (v) => {
    flow.pasted = v
  },
  pasteOutside: (v) => {
    flow.payoutPasted = v
    if (v) flow.payoutMode = 'paste'
  },
  refund: (v) => {
    flow.refund = v
  },
}

function onInput(e: Event) {
  const input = e.target as HTMLInputElement
  if (input.id === 'pickSearch') {
    state.pickQuery = input.value
    return render()
  }
  const field = FIELDS[input.id]
  if (field) {
    field(input.value.trim())
    return render()
  }
  if (input.id !== 'amount') return
  const clean = cleanAmount(input.value)
  Object.assign(state, { amount: clean, dollars: null })
  if (Number(clean) > 0) requote(450, true)
  else stopQuotes()
  state.loading = Number(clean) > 0
  render()
}

/** Enter in the coin list's search picks the first match. */
function onKey(e: KeyboardEvent) {
  if (e.key !== 'Enter') return
  if ((e.target as HTMLElement).id === 'pickSearch')
    (document.querySelector('.list .opt') as HTMLButtonElement | null)?.click()
}

export function wireEvents(root: HTMLElement) {
  root.addEventListener('input', onInput)
  root.addEventListener('keydown', onKey)
  root.addEventListener('click', onClick)
}
