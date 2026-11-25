// The MCP Apps bridge to the chat app: the card's own server tools, what it tells the model, links, and (lab card
// only) a quiet test log on the server.

import { App } from '@modelcontextprotocol/ext-apps'
import { LAB } from './config'

export const app = new App({ name: 'Hashi', version: '0.2.0' }, {}, { autoResize: true })

let connected = false
const queued: { step: string; ok: boolean; detail?: string }[] = []

export const isConnected = () => connected
export function markConnected() {
  connected = true
  for (const entry of queued.splice(0)) send(entry)
}

const send = (entry: { step: string; ok: boolean; detail?: string }) =>
  app.callServerTool({ name: 'card_log', arguments: entry }).catch(() => {})

/** Lab card only: one line in the server's test log. */
export function report(step: string, ok: boolean, detail?: unknown) {
  if (!LAB) return
  let text: string | undefined
  try {
    text = detail === undefined ? undefined : typeof detail === 'string' ? detail : JSON.stringify(detail)
  } catch {
    text = String(detail)
  }
  const entry = { step, ok, ...(text ? { detail: text.slice(0, 3900) } : {}) }
  if (connected) send(entry)
  else queued.push(entry)
}

export const errText = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e))

export function watchPageErrors() {
  window.addEventListener('error', (e) =>
    report('page error', false, `${e.message} @ ${e.filename}:${e.lineno}`),
  )
  window.addEventListener('unhandledrejection', (e) =>
    report('unhandled rejection', false, errText(e.reason)),
  )
  document.addEventListener('securitypolicyviolation', (e) =>
    report('csp blocked', false, `${e.violatedDirective} ${e.blockedURI}`),
  )
}

export const textOf = (r: { content?: unknown }) =>
  (r.content as { type: string; text?: string }[] | undefined)?.find((c) => c.type === 'text')?.text ??
  'Something went wrong'

/** One of the card's own tools (hidden from the model); a refusal comes back as an error in the server's words. */
export async function callCard<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const result = await app.callServerTool({ name, arguments: args })
  if (result.isError) throw new Error(textOf(result))
  return result.structuredContent as T
}

/** What the model should know about the card now (it reads this on the person's next message). */
export const tell = (text: string) =>
  app.updateModelContext({ content: [{ type: 'text', text }] }).catch(() => {})

export async function openLink(url: string | undefined, what: string) {
  if (!url) return
  try {
    const r = await app.openLink({ url })
    report(`open ${what}`, !r.isError, r)
  } catch (e) {
    report(`open ${what}`, false, errText(e))
  }
}
