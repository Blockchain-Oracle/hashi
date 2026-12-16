// Quotes from Hashi's server (hashi_swap): a fresh one when the pair or amount changes, and a live refresh every
// 15 seconds while the routes or the review show, as hashi.cash refreshes its own.

import { chainName } from './assets'
import { refreshBalances } from './balances'
import { REFRESH_MS } from './config'
import { app, errText, isConnected, report, tell } from './host'
import { assetOf, flow, state } from './state'
import type { CardQuote } from './types'
import { render } from './views'

type ToolResult = { structuredContent?: unknown; isError?: boolean | undefined; content?: unknown }

/** A quote arrived (from the chat's own call or the card's): keep it, keep the chosen route if it's still there. */
export function takeQuote(result: ToolResult) {
  answered = true
  state.loading = false
  state.updating = false
  if (result.isError || !result.structuredContent) {
    report('quote failed', false, result.content)
    if (state.view === 'main') render()
    return
  }
  const q = result.structuredContent as CardQuote
  state.quote = q
  Object.assign(state, { from: q.from, to: q.to, dollars: null })
  // As typed when it's the same number: "0.10" never turns into "0.1" under the cursor.
  if (Number(q.amount) !== Number(state.amount)) state.amount = q.amount
  if (!q.routes.some((r) => r.provider === state.selected))
    state.selected = q.routes.find((r) => r.best)?.provider ?? null
  if (state.view === 'main' || state.view === 'review') render()
}

let timer: ReturnType<typeof setTimeout> | undefined
let sequence = 0
/** Whether any quote has arrived yet (the chat's own call included). */
let answered = false

/** Nothing to price: what is on its way is dropped. */
export function stopQuotes() {
  clearTimeout(timer)
  sequence++
  state.loading = false
  state.updating = false
}

/**
 * A new quote. A changed pair or amount shows the loading rows; a live refresh only dims the routes. The request
 * is numbered at once, so an answer to an older one (for an amount since retyped) is dropped, never shown.
 */
export function requote(delay = 400, fresh = true) {
  stopQuotes()
  if (state.dollars === null && !(Number(state.amount) > 0)) {
    if (state.view === 'main') render()
    return
  }
  const seq = sequence
  timer = setTimeout(async () => {
    if (fresh) state.loading = true
    else state.updating = true
    if (state.view === 'main' && fresh) render()
    const started = performance.now()
    try {
      const { from, to, dollars } = state
      const asked = { from, to, ...(dollars === null ? { amount: Number(state.amount) } : { dollars }) }
      const result = await app.callServerTool({
        name: 'hashi_swap',
        arguments: asked,
      })
      if (seq !== sequence) return
      const q = result.structuredContent as Pair | undefined
      if (q && differs(q, asked)) return
      takeQuote(result)
      report(
        fresh ? 'requote through Hashi' : 'live refresh',
        !result.isError,
        `${Math.round(performance.now() - started)} ms`,
      )
      if (fresh) tellQuote()
    } catch (e) {
      report('requote through Hashi', false, errText(e))
      state.loading = false
      state.updating = false
      if (state.view === 'main') render()
    }
  }, delay)
}

/** The model hears what the card now shows, so its next answer matches it. */
function tellQuote() {
  const best = state.quote?.routes.find((r) => r.best)
  const pay = assetOf(state.from)
  const receive = assetOf(state.to)
  tell(
    `The Hashi card now shows ${state.amount} ${pay.symbol} on ${chainName(pay.chain)} → ${best ? `${best.amountOut} ${receive.symbol}` : receive.symbol} on ${chainName(receive.chain)}.`,
  )
}

/**
 * The chat app's own call (hashi_swap) answers through the host. If it never hands the card that result, the card
 * asks for the quote itself rather than loading for ever; each new input from the host arms this again.
 */
let fallback: ReturnType<typeof setTimeout> | undefined
export function awaitHostQuote(after: number) {
  answered = false
  clearTimeout(fallback)
  fallback = setTimeout(() => {
    if (!answered && state.view === 'main') requote(0, true)
  }, after)
}

type Pair = { from?: string | undefined; to?: string | undefined; amount?: string | number | undefined }

/** What the chat's latest call asked for: only its own result is taken. */
let hostAsked: Pair | undefined
/** The request number when that call came in: a card request since means the person changed something. */
let hostSequence = 0

/** The chat asked for a quote: any card request still on its way is dropped, so it can't overwrite the new pair. */
export function noteHostInput(asked: Pair) {
  hostAsked = asked
  clearTimeout(timer)
  hostSequence = ++sequence
}

/** A quote for something other than `asked` (only the fields asked are compared). */
const differs = (q: Pair, asked: Pair) =>
  (asked.from !== undefined && q.from !== asked.from) ||
  (asked.to !== undefined && q.to !== asked.to) ||
  (asked.amount !== undefined && Number(q.amount) !== Number(asked.amount))

/**
 * The host's result for its own call. A result for an earlier call is dropped, and so is any once the card has asked
 * for its own quote since (the person changed something there), instead of overwriting what's on screen.
 */
export function takeHostQuote(result: ToolResult) {
  const q = result.structuredContent as Pair | undefined
  if (q && hostAsked && differs(q, hostAsked)) return
  if (sequence !== hostSequence) return
  takeQuote(result)
}

/** Live quote and the paying wallet's balance, paused while anything is typed, a wallet is busy, or out of sight. */
export function startLiveRefresh() {
  setInterval(() => {
    const typing = document.activeElement?.tagName === 'INPUT'
    const shown = state.view === 'main' || state.view === 'review'
    const visible = document.visibilityState === 'visible'
    if (!isConnected() || !shown || !visible || state.loading || flow.busy || typing) return
    requote(0, false)
    void refreshBalances()
  }, REFRESH_MS)
}
