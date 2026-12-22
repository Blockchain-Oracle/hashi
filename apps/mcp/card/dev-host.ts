// A small MCP Apps host for checking the card on this machine before a real chat app sees it. Like Claude, it runs
// the card on a different origin (127.0.0.1 vs localhost) behind the CSP the card declares, connects over the MCP
// Apps bridge, calls hashi_swap, and hands the card the tool input and result.

import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const log = (line: string) =>
  document
    .getElementById('hostlog')
    ?.insertAdjacentHTML('afterbegin', `<div>${new Date().toLocaleTimeString()} ${line}</div>`)

const hostInfo = { name: 'hashi-dev-host', version: '0.0.1' }
const query = new URLSearchParams(location.search)
// ?from=USDC.base&to=BCH&amount=50 (or &dollars=50) opens the card on that ask, as a chat would; else the default below.
const args = {
  from: query.get('from') ?? 'USDC.ethereum',
  to: query.get('to') ?? 'MUSD',
  ...(query.has('dollars')
    ? { dollars: Number(query.get('dollars')) }
    : { amount: Number(query.get('amount') ?? 50) }),
}
// ?lab shows the lab card (wallets inside the chat) from /lab/mcp; without it, the public card from /mcp.
const lab = query.has('lab')

const client = new Client(hostInfo)
await client.connect(new StreamableHTTPClientTransport(new URL(lab ? '/lab/mcp' : '/mcp', location.origin)))
log('MCP client connected')

// The bridge listens before the card loads (as real hosts do), so the card's first message isn't missed.
const iframe = document.createElement('iframe')
iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms')
iframe.style.cssText = 'width:100%;height:640px;border:0;display:block'
document.getElementById('frame')?.append(iframe)

const bridge = new AppBridge(client, hostInfo, {
  openLinks: {},
  serverTools: {},
  logging: {},
  updateModelContext: { text: {} },
})
bridge.onopenlink = async ({ url }) => {
  log(`open-link ${url}`)
  return {}
}
bridge.onrequestdisplaymode = async ({ mode }) => {
  log(`display mode asked: ${mode}`)
  return { mode: 'inline' }
}
bridge.onupdatemodelcontext = async (params) => {
  log(`model context: ${JSON.stringify(params.content ?? params.structuredContent)}`)
  return {}
}
bridge.onsizechange = ({ height }) => {
  if (height) iframe.style.height = `${height}px`
}
// ?swap=<id> opens the card on a swap, as hashi_swap_status does when someone asks about it in a chat.
const swapId = query.get('swap')
const call = swapId
  ? { name: 'hashi_swap_status', arguments: { id: swapId } }
  : { name: 'hashi_swap', arguments: args }

bridge.oninitialized = async () => {
  log('card initialized')
  bridge.sendToolInput({ arguments: call.arguments })
  const result = await client.callTool(call)
  bridge.sendToolResult(result as Parameters<typeof bridge.sendToolResult>[0])
  log('tool result sent')
}
await bridge.connect(new PostMessageTransport(iframe.contentWindow as Window, iframe.contentWindow as Window))
const theme = new URLSearchParams(location.search).has('dark') ? 'dark' : 'light'
if (theme === 'dark') {
  document.documentElement.style.colorScheme = 'dark'
  document.body.style.cssText = 'background:#262624;color:#faf9f5'
  const you = document.querySelector('.you') as HTMLElement | null
  if (you) you.style.background = '#141413'
}
bridge.setHostContext({
  theme,
  displayMode: 'inline',
  availableDisplayModes: ['inline', 'fullscreen'],
  platform: 'web',
})
// ?same loads the card from this origin so a browser tool can look inside it; the CSP header applies either way.
const view = `/dev-view${lab ? '?lab' : ''}`
iframe.src = query.has('same') ? view : `http://127.0.0.1:${location.port}${view}`
