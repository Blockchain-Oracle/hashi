// The Hashi card for chat apps (an MCP App). Laid out like the "Bridge right in the chat" banner and built from
// hashi.cash's own components; the person edits the swap, reviews it and approves in their own wallets, all in the
// chat. The swap itself runs on Hashi's MCP server with hashi.cash's engine (engine/swaps.ts).
//
//   config, types, assets   what the server tells the card; the coins, chains and wallets
//   state, memory           what the card holds; what this browser remembers
//   host                    the MCP Apps bridge: the card's server tools, the model's context, links
//   quotes, swap            pricing; starting a swap, the wallet's deposit, reading it back
//   wallets/                Bitcoin Cash (WizardConnect, held by the server) and EVM (WalletConnect, loaded on use)
//   views/, ui/, styles/    one file per screen, shared pieces, one stylesheet per hashi.cash component
//   events                  what each button and field does

import type { McpUiHostContext } from '@modelcontextprotocol/ext-apps'
import { applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps'
import { plainNumber } from '../../web/lib/format'
import { wireEvents } from './events'
import { app, errText, markConnected, report, watchPageErrors } from './host'
import { awaitHostQuote, noteHostInput, startLiveRefresh, takeHostQuote } from './quotes'
import { session, state } from './state'
import { injectStyles } from './styles'
import { lookUpSwap, offerLastSwap, showSwap } from './swap'
import type { SwapView } from './types'
import { fitAmounts } from './ui/fit'
import { render } from './views'

const UNANSWERED_MS = 8_000

function applyContext(ctx: McpUiHostContext | undefined) {
  if (!ctx) return
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme)
    document.documentElement.classList.toggle('dark', ctx.theme === 'dark')
  }
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables)
  const s = ctx.safeAreaInsets
  if (s) document.body.style.padding = `${s.top}px ${s.right}px ${s.bottom}px ${s.left}px`
}

// hashi_swap opens the card on a quote; hashi_swap_status opens it on a swap (its input is the swap's id).
app.ontoolinput = ({ arguments: args }) => {
  const a = (args ?? {}) as { from?: string; to?: string; amount?: number; dollars?: number; id?: string }
  if (a.id) {
    state.view = 'track'
    session.swap = null
    session.lookupId = a.id
    return render()
  }
  if (a.from) state.from = a.from
  if (a.to) state.to = a.to
  // Asked for in dollars, the first quote says how much of the coin that is.
  if (a.dollars) Object.assign(state, { amount: '', dollars: a.dollars })
  else if (a.amount) Object.assign(state, { amount: plainNumber(a.amount), dollars: null })
  noteHostInput(a)
  state.loading = true
  awaitHostQuote(UNANSWERED_MS)
  render()
}

app.ontoolresult = (result) => {
  const opened = result.structuredContent as { mode?: string; swap?: SwapView } | undefined
  if (opened?.mode === 'track' && opened.swap) {
    report('card opened on a swap', true, { status: opened.swap.status })
    return showSwap(opened.swap)
  }
  if (state.view === 'track' && result.isError) {
    session.missing = true
    return render()
  }
  takeHostQuote(result)
  report('card drew the quote', !result.isError)
}

app.onhostcontextchanged = (ctx) => applyContext({ ...app.getHostContext(), ...ctx })

watchPageErrors()
injectStyles()
const root = document.getElementById('root') as HTMLElement
wireEvents(root)
// The chat's width changes (a side panel opens, the window resizes): amounts fit again.
new ResizeObserver(() => fitAmounts(root)).observe(root)
render()
startLiveRefresh()

app
  .connect()
  .then(() => {
    markConnected()
    const ctx = app.getHostContext()
    applyContext(ctx)
    report('card connected', true, {
      host: app.getHostVersion(),
      origin: location.origin,
      userAgent: navigator.userAgent,
      platform: ctx?.platform,
      displayMode: ctx?.displayMode,
      openLinks: Boolean(app.getHostCapabilities()?.openLinks),
    })
    void offerLastSwap()
    // A WalletConnect session this chat app's card already has comes back connected, as AppKit's does on hashi.cash.
    void import('./wallets/evm').then((w) => w.restoreWallet())
    // A chat app that opens the card but never hands it the tool's result: the card fetches it itself.
    awaitHostQuote(UNANSWERED_MS)
    setTimeout(() => void lookUpSwap(), UNANSWERED_MS)
  })
  .catch((e) => report('card connect', false, errText(e)))
