// Hashi's MCP server (mcp.hashi.cash). `hashi_swap` prices a swap between Bitcoin Cash and a coin on another network with
// Hashi's own engine (apps/web/lib) and opens the Hashi card, an MCP App, in hosts that draw them (Claude, ChatGPT, VS Code,
// Cursor, Goose…); the person approves it right there, in their own wallet, and the card tracks it. `hashi_swap_status`
// reopens a swap by its id. Hosts without cards get the same quote and status as text, with a hashi.cash link.
//
// Swaps run on this server with Hashi's own runner (engine/swaps.ts): the deposit goes from the person's wallet (or
// an exchange) to NEAR Intents or THORChain, and PUSD/MUSD is bought by the swap's own contract on arrival, so the
// swap finishes even when the chat is closed. The server never holds the person's funds or wallet keys; it holds only
// each swap's one-use trade key, which can only pay that person.
//
//   /mcp       the public connector.
//   /lab/mcp   the same card, and every step it takes is written to lab.jsonl (for testing new hosts).
//
// Run:    pnpm build && node --env-file=.env server.mjs        (PORT 3401; PUBLIC_URL in production)
// Local:  http://localhost:3401/dev-host                       (a small MCP Apps host with the spec's CSP)

import { createHash } from 'node:crypto'
import { appendFile, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from '@modelcontextprotocol/ext-apps/server'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import express from 'express'
import { z } from 'zod'
import {
  BCH_IDS,
  bchBalances,
  COIN_IDS,
  COINS_IN_WORDS,
  cancelSwap,
  checkStorage,
  depositSent,
  loadSwap,
  pairingStatus,
  payFromBchWallet,
  publicMessage,
  publicView,
  quoteCard,
  relayDeposit,
  startCardSwap,
  startPairing,
  startWorker,
  viewText,
} from './dist-server/engine.mjs'

const PRODUCTION = process.env.NODE_ENV === 'production'
const PORT = Number(process.env.PORT ?? 3401)
const HOST = process.env.HOST ?? (PRODUCTION ? '0.0.0.0' : '127.0.0.1')
const REOWN_PROJECT_ID = process.env.REOWN_PROJECT_ID ?? ''
const SITE_URL = (process.env.SITE_URL ?? 'https://hashi.cash').replace(/\/$/, '')
const DOCS_URL = (process.env.DOCS_URL ?? 'https://docs.hashi.cash').replace(/\/$/, '')
/** Requests per minute per client address on the MCP endpoints. */
const RATE_PER_MINUTE = Number(process.env.RATE_PER_MINUTE ?? 600)
const LAB_LOG = new URL('./lab.jsonl', import.meta.url)
const CARD_URI = 'ui://hashi/swap-card'
/** The most of any coin a quote is asked for; what a route can really take, the route says. */
const MAX_AMOUNT = 10_000_000
const ASSETS = new URL('./assets/', import.meta.url)
const ICON = `data:image/png;base64,${(await readFile(new URL('icon-96.png', ASSETS))).toString('base64')}`

/** The public origin a request reached us on: PUBLIC_URL in production, else the request's own host. */
function originOf(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/$/, '')
  const host = req.get('x-forwarded-host') ?? req.get('host')
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host ?? '')
  return `${local ? 'http' : 'https'}://${host}`
}

/** Claude's sandbox origin for a connector URL: first 32 hex of SHA-256(url) + .claudemcpcontent.com. */
function claudeDomain(serverUrl) {
  return `${createHash('sha256').update(serverUrl).digest('hex').slice(0, 32)}.claudemcpcontent.com`
}

async function labLog(entry) {
  const line = { at: new Date().toISOString(), ...entry }
  console.log(JSON.stringify(line))
  await appendFile(LAB_LOG, `${JSON.stringify(line)}\n`).catch(() => {})
}

function swapLink(q) {
  return `${SITE_URL}/swap?from=${encodeURIComponent(q.from)}&to=${encodeURIComponent(q.to)}&amount=${encodeURIComponent(q.amount)}`
}

function quoteText(q) {
  const best = q.routes.find((r) => r.best) ?? q.routes[0]
  if (!best) {
    const why = q.unavailable.map((u) => `${u.name}: ${u.message}`).join('; ')
    return `No route can take ${q.amount} ${q.pay.symbol} on ${q.pay.chainName} into ${q.receive.symbol} right now${why ? ` (${why})` : ''}. Try another amount, or ${swapLink(q)}`
  }
  const lines = q.routes.map(
    (r) =>
      `- ${r.name}${r.via ? ` → ${r.via}` : ''}: ${r.amountOut} ${r.unit}, ${r.eta}, ${r.fees ?? 'fees not known'}, ${r.approvals}${r.best ? ' (best return)' : ''}${r.fastest ? ' (fastest)' : ''}`,
  )
  return [
    `Hashi: ${q.amount} ${q.pay.symbol} on ${q.pay.chainName} → ${best.amountOut} ${q.receive.symbol} on ${q.receive.chainName}.`,
    ...lines,
    `Approve it in the Hashi card, in your own wallet, or at ${swapLink(q)}`,
  ].join('\n')
}

function cardHtml(origin, lab) {
  // Small on purpose: the card's code is card.js (and its chunks) on this server's own origin.
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><title>Hashi</title>
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Figtree:wght@400;500;600;700;800&family=Geist+Mono:wght@400;500;600;700&display=swap">
<script>window.HASHI_CARD = ${JSON.stringify({ origin, lab, siteUrl: SITE_URL, docsUrl: DOCS_URL, reownProjectId: REOWN_PROJECT_ID })}</script>
</head><body><div id="root"></div>
<script type="module" src="${origin}/card.js"></script></body></html>`
}

/** What the card asks the host's sandbox to allow: this server, and the wallet relays. */
/** The key a card got when it started a swap (32 random bytes, base64url). */
const CARD_KEY = z.string().regex(/^[A-Za-z0-9_-]{43}$/)

/** WalletConnect's Verify API (docs.reown.com/advanced/security/content-security-policy). */
const VERIFY = ['https://verify.walletconnect.org', 'https://verify.walletconnect.com']

function uiMeta(origin) {
  const wallets = [
    // WalletConnect (docs.reown.com CSP guidance). rpc.walletconnect.org is also the card's chain RPC, as on hashi.cash.
    'https://rpc.walletconnect.org',
    'https://rpc.walletconnect.com',
    'wss://relay.walletconnect.org',
    'wss://relay.walletconnect.com',
    'https://relay.walletconnect.org',
    'https://relay.walletconnect.com',
    'https://pulse.walletconnect.org',
    'https://api.web3modal.org',
    'https://keys.walletconnect.org',
    // WalletConnect Verify: tells the wallet which site asks (its attestation is a frame, its key a fetch).
    ...VERIFY,
    // WizardConnect relays (@wizardconnect/core key-exchange.js)
    'wss://relay.riften.net',
    'wss://relay.cauldron.quest',
  ]
  return {
    csp: {
      connectDomains: [origin, ...wallets],
      resourceDomains: [origin, 'https://fonts.googleapis.com', 'https://fonts.gstatic.com'],
      frameDomains: VERIFY,
    },
    permissions: { clipboardWrite: {} },
    prefersBorder: false,
  }
}

/** The CSP the MCP Apps spec tells hosts to build from a resource's declared domains (no WebAssembly, no eval). */
function cspHeader({ connectDomains = [], resourceDomains = [], frameDomains = [] }) {
  const res = resourceDomains.join(' ')
  return [
    "default-src 'none'",
    `script-src 'self' 'unsafe-inline' ${res}`,
    `style-src 'self' 'unsafe-inline' ${res}`,
    `img-src 'self' data: ${res}`,
    `font-src 'self' ${res}`,
    `media-src 'self' data: ${res}`,
    `connect-src 'self' ${connectDomains.join(' ')}`,
    frameDomains.length ? `frame-src ${frameDomains.join(' ')}` : "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
  ].join('; ')
}

function buildServer(req, path, lab) {
  const origin = originOf(req)
  const userAgent = req.get('user-agent') ?? ''
  const forClaude = /claude|anthropic/i.test(userAgent)
  const server = new McpServer(
    {
      name: 'hashi',
      title: 'Hashi',
      version: '1.0.0',
      websiteUrl: SITE_URL,
      icons: [{ src: ICON, mimeType: 'image/png', sizes: ['96x96'] }],
    },
    {
      instructions: `Hashi swaps between Bitcoin Cash (BCH, or the dollar tokens PUSD and MUSD) and coins on other networks, either way: ${COINS_IN_WORDS}. One side is always on Bitcoin Cash. When someone asks to swap, bridge, buy or sell any of these for BCH, PUSD or MUSD, call hashi_swap. The Hashi card shows every route; the person approves the swap in their own wallet.`,
    },
  )

  registerAppTool(
    server,
    'hashi_swap',
    {
      title: 'Swap with Bitcoin Cash',
      description:
        'Price a swap between Bitcoin Cash and a coin on another network, on every route Hashi has (NEAR Intents and THORChain, with Cauldron for PUSD and MUSD), and show the Hashi card, where the person can change the amount and the coins, flip the direction, pick the route and approve it in their own wallet. Exactly one side is BCH, PUSD or MUSD; the other is a coin as SYMBOL.network. Give amount (of the coin paid) or dollars, not both. Read-only: nothing moves until the person approves in their wallet.',
      inputSchema: {
        from: z
          .enum([...COIN_IDS, ...BCH_IDS])
          .describe(
            'What the person pays with: a coin as SYMBOL.network (USDC.base, ETH.ethereum, BTC.bitcoin, USDT.tron, SOL.solana, …), or BCH, PUSD or MUSD',
          ),
        to: z
          .enum([...BCH_IDS, ...COIN_IDS])
          .default('BCH')
          .describe(
            'What the person receives: BCH, PUSD or MUSD on Bitcoin Cash, or a coin as SYMBOL.network. One side is on Bitcoin Cash, the other is not',
          ),
        amount: z
          .number()
          .positive()
          .max(MAX_AMOUNT)
          .optional()
          .describe('How much of the coin paid: 0.05 with ETH.base is 0.05 ETH'),
        dollars: z
          .number()
          .positive()
          .max(MAX_AMOUNT)
          .optional()
          .describe(
            'Instead of amount, when the person names dollars ("$100 of ETH"): worked out at the live price',
          ),
      },
      annotations: {
        title: 'Swap with Bitcoin Cash',
        readOnlyHint: true,
        openWorldHint: true,
        idempotentHint: true,
      },
      _meta: { ui: { resourceUri: CARD_URI } },
    },
    async ({ from, to, amount, dollars }) => {
      try {
        const q = await quoteCard(from, to, { amount, dollars })
        return { content: [{ type: 'text', text: quoteText(q) }], structuredContent: q }
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: `No quote: ${error.message}` }] }
      }
    },
  )

  registerAppTool(
    server,
    'hashi_swap_status',
    {
      title: 'Hashi swap status',
      description:
        'Show where a Hashi swap is, by the swap id the Hashi card gave: deposit, bridge, the trade into PUSD or MUSD, and the transactions. Opens the card on that swap.',
      inputSchema: { id: z.string().uuid().describe('The swap id, from the Hashi card') },
      annotations: {
        title: 'Hashi swap status',
        readOnlyHint: true,
        openWorldHint: true,
        idempotentHint: true,
      },
      _meta: { ui: { resourceUri: CARD_URI } },
    },
    async ({ id }) => {
      const record = await loadSwap(id)
      if (!record) return { isError: true, content: [{ type: 'text', text: 'No Hashi swap with that id.' }] }
      const view = publicView(record)
      return {
        content: [{ type: 'text', text: viewText(view) }],
        structuredContent: { mode: 'track', swap: view },
      }
    },
  )

  // Tools the card calls (hidden from the model): starting the swap, the deposit it sent, reads, wallet pairing.
  const appOnly = { ui: { resourceUri: CARD_URI, visibility: ['app'] } }
  const fail = (error) => ({ isError: true, content: [{ type: 'text', text: publicMessage(error) }] })
  const card = (name, title, inputSchema, run) =>
    registerAppTool(
      server,
      name,
      {
        title,
        description: `Internal to the Hashi card: ${title.toLowerCase()}.`,
        inputSchema,
        _meta: appOnly,
      },
      async (args) => {
        try {
          const structuredContent = await run(args)
          return { content: [{ type: 'text', text: 'ok' }], structuredContent }
        } catch (error) {
          if (lab)
            await labLog({
              step: `server: ${name} failed`,
              ok: false,
              detail: error instanceof Error ? error.message : String(error),
              userAgent,
            })
          return fail(error)
        }
      },
    )

  card(
    'swap_start',
    'Start a swap with a real quote',
    {
      from: z.enum([...COIN_IDS, ...BCH_IDS]),
      to: z.enum([...BCH_IDS, ...COIN_IDS]),
      amount: z
        .string()
        .regex(/^\d+(\.\d+)?$/)
        .max(24),
      provider: z.enum(['near', 'thorchain']),
      payBy: z.enum(['wallet', 'send', 'gasless']),
      minOut: z.string().regex(/^\d{1,40}$/),
      stableAddress: z.string().min(20).max(100),
      bchAddress: z.string().min(20).max(120).optional(),
      bchToken: z.string().min(20).max(120).optional(),
      pairingId: z.string().uuid().optional(),
    },
    // The key goes to the card once, here: it is what lets that card report the deposit or cancel.
    async (input) => {
      const { record, key } = await startCardSwap(input)
      return { swap: publicView(record), key }
    },
  )
  card(
    'swap_deposited',
    'Note the deposit the wallet sent',
    { id: z.string().uuid(), key: CARD_KEY, txHash: z.string().min(40).max(120) },
    async ({ id, key, txHash }) => ({ swap: publicView(await depositSent(id, key, txHash)) }),
  )
  card(
    'swap_relay',
    'Send a gasless USDC authorisation to the relayer',
    {
      id: z.string().uuid(),
      key: CARD_KEY,
      from: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
      validAfter: z.string().regex(/^\d+$/),
      validBefore: z.string().regex(/^\d+$/),
      nonce: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
      v: z.number().int(),
      r: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
      s: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
    },
    async ({ id, key, ...auth }) => ({ swap: publicView(await relayDeposit(id, key, auth)) }),
  )
  card(
    'swap_pay_bch',
    'Ask the paired Bitcoin Cash wallet to pay a swap out of Bitcoin Cash',
    {
      id: z.string().uuid(),
      key: CARD_KEY,
      pairingId: z.string().uuid(),
      // After prices moved: the lower floor the person accepted, for the stage that refused.
      accept: z
        .object({ stage: z.enum(['sale', 'bridge']), floor: z.string().regex(/^\d{1,40}$/) })
        .optional(),
    },
    async ({ id, key, pairingId, accept }) => ({
      swap: publicView(await payFromBchWallet(id, key, pairingId, accept)),
    }),
  )
  card(
    'swap_cancel',
    'Cancel a swap nothing was sent to',
    { id: z.string().uuid(), key: CARD_KEY },
    async ({ id, key }) => ({ swap: publicView(await cancelSwap(id, key)) }),
  )
  card('swap_view', 'Read where a swap is', { id: z.string().uuid() }, async ({ id }) => {
    const record = await loadSwap(id)
    if (!record) throw new Error('No such swap')
    return { swap: publicView(record) }
  })
  card('bch_pair_start', 'Open a WizardConnect pairing held by Hashi', {}, async () => {
    const p = startPairing(`${origin}/icon.png`)
    if (lab) await labLog({ step: 'server: WizardConnect pairing opened', ok: true, userAgent })
    return p
  })
  card('bch_pair_status', 'Read a WizardConnect pairing', { id: z.string().max(64) }, async ({ id }) =>
    pairingStatus(id),
  )
  card(
    'bch_balance',
    'Read what the paired Bitcoin Cash wallet holds',
    { id: z.string().max(64) },
    ({ id }) => bchBalances(id),
  )

  if (lab) {
    registerAppTool(
      server,
      'card_log',
      {
        title: 'Card test log',
        description: 'Internal to the Hashi card: records a step of a lab test.',
        inputSchema: { step: z.string().max(80), ok: z.boolean(), detail: z.string().max(4000).optional() },
        _meta: appOnly,
      },
      async ({ step, ok, detail }) => {
        await labLog({ step, ok, detail, userAgent })
        return { content: [{ type: 'text', text: 'noted' }] }
      },
    )
  }

  registerAppResource(
    server,
    'Hashi swap card',
    CARD_URI,
    { description: 'The Hashi swap card' },
    async () => {
      const ui = uiMeta(origin)
      if (forClaude) ui.domain = claudeDomain(`${origin}${path}`)
      if (lab)
        await labLog({
          step: 'server: card requested',
          ok: true,
          detail: JSON.stringify({ origin, domain: ui.domain ?? null }),
          userAgent,
        })
      return {
        contents: [
          { uri: CARD_URI, mimeType: RESOURCE_MIME_TYPE, text: cardHtml(origin, lab), _meta: { ui } },
        ],
      }
    },
  )

  return server
}

const app = express()
app.disable('x-powered-by')
app.set('trust proxy', 1)
app.use(express.json({ limit: '256kb' }))

// A small fixed-window limit per client address, generous enough for every chat app's own servers.
const hits = new Map()
setInterval(() => hits.clear(), 60_000).unref()
function rateLimit(req, res, next) {
  const key = req.ip ?? 'unknown'
  const n = (hits.get(key) ?? 0) + 1
  hits.set(key, n)
  if (n > RATE_PER_MINUTE) {
    return res.status(429).json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Too many requests. Try again in a minute.' },
      id: null,
    })
  }
  next()
}

// Streamable HTTP, stateless: every MCP message is a POST and gets a fresh server.
function mcpEndpoint(path, lab) {
  app.post(path, rateLimit, async (req, res) => {
    if (lab && req.body?.method === 'initialize') {
      await labLog({
        step: 'server: initialize',
        ok: true,
        detail: JSON.stringify({
          client: req.body?.params?.clientInfo,
          capabilities: req.body?.params?.capabilities,
        }),
        userAgent: req.get('user-agent'),
      })
    }
    const server = buildServer(req, path, lab)
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
    res.on('close', () => {
      transport.close()
      server.close()
    })
    try {
      await server.connect(transport)
      await transport.handleRequest(req, res, req.body)
    } catch (error) {
      console.error('mcp request failed', error)
      if (!res.headersSent)
        res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null })
    }
  })
  const notAllowed = (_req, res) =>
    res
      .status(405)
      .set('allow', 'POST')
      .json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null })
  app.get(path, notAllowed)
  app.delete(path, notAllowed)
}
mcpEndpoint('/mcp', false)
mcpEndpoint('/lab/mcp', true)

const cors = { 'access-control-allow-origin': '*' }

// The card's bundle and its chunks, with CORS so a sandboxed frame can import them as modules. Chunk names carry
// a content hash, so they cache for a year; card.js is the entry and is revalidated.
app.get('/:name.js', async (req, res, next) => {
  if (req.params.name === 'dev-host') return next()
  if (!/^[\w-]+$/.test(req.params.name)) return res.status(404).end()
  const file = await readFile(new URL(`./dist/${req.params.name}.js`, import.meta.url)).catch(() => null)
  if (!file) return res.status(404).end()
  const cache = req.params.name.startsWith('chunk-')
    ? 'public, max-age=31536000, immutable'
    : 'public, max-age=60'
  res
    .set({
      ...cors,
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': PRODUCTION ? cache : 'no-store',
    })
    .send(file)
})
// Hashi's marks: the app icon and the token, chain and route logos (rendered from the ones hashi.cash uses).
app.get('/icon.png', async (_req, res) => {
  res
    .set({ ...cors, 'content-type': 'image/png', 'cache-control': 'public, max-age=86400' })
    .send(await readFile(new URL('icon-96.png', ASSETS)))
})
app.get('/logos/:file', async (req, res) => {
  if (!/^[\w-]+\.(svg|png)$/.test(req.params.file)) return res.status(404).end()
  const file = await readFile(new URL(`logos/${req.params.file}`, ASSETS)).catch(() => null)
  if (!file) return res.status(404).end()
  res
    .set({ ...cors, 'cache-control': 'public, max-age=86400' })
    .type(req.params.file.endsWith('.svg') ? 'image/svg+xml' : 'image/png')
    .send(file)
})

app.get('/health', (_req, res) => res.json({ ok: true }))
// mcp.hashi.cash is the connector's home: the guide to adding Hashi to every AI (assets/guide/index.html), with its
// screens, logos and fonts under /guide. It lives here, with the connector, not on hashi.cash's docs.
const GUIDE = await readFile(new URL('guide/index.html', ASSETS), 'utf8')
app.get('/', (_req, res) => {
  res
    .set({ 'cache-control': PRODUCTION ? 'public, max-age=300' : 'no-store' })
    .type('html')
    .send(GUIDE)
})
app.use(
  '/guide',
  express.static(fileURLToPath(new URL('guide/', ASSETS)), { maxAge: PRODUCTION ? '1d' : 0, index: false }),
)

// The lab log and the local test host are for this machine only (never through the proxy, never in production).
const localOnly = (req, res, next) =>
  !PRODUCTION &&
  /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.get('host') ?? '') &&
  !req.get('cf-connecting-ip') &&
  !req.get('x-forwarded-for')
    ? next()
    : res.status(404).end()
app.get('/lab/log', localOnly, async (_req, res) => {
  res.type('text/plain').send(await readFile(LAB_LOG, 'utf8').catch(() => ''))
})
app.get('/dev-host.js', localOnly, async (_req, res) => {
  res.type('text/javascript').send(await readFile(new URL('./dist/dev-host.js', import.meta.url)))
})
// http://localhost:3401/dev-host (public card) or /dev-host?lab (lab card); add &dark or &same.
app.get('/dev-host', localOnly, (_req, res) => {
  res
    .type('html')
    .send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hashi card · test host</title>
<style>body{margin:0;font:15px/1.5 system-ui;background:#f5f4ed;color:#141413}main{max-width:780px;margin:24px auto;padding:0 16px}
.you{margin:10px 0 18px auto;max-width:70%;width:fit-content;background:#e9e6dc;border-radius:16px;padding:10px 16px}
.claude{margin:0 0 12px}#hostlog{display:none}</style></head>
<body><main><div class="you">Swap 50 USDC on Ethereum for MUSD</div><div class="claude">Here's <b>Hashi</b>, with every route priced.</div>
<div id="frame"></div><div id="hostlog"></div></main><script type="module" src="/dev-host.js"></script></body></html>`)
})
app.get('/dev-view', localOnly, (req, res) => {
  const lab = 'lab' in req.query
  const origin = `http://localhost:${PORT}`
  res.set('content-security-policy', cspHeader(uiMeta(origin).csp))
  res.type('html').send(cardHtml(origin, lab))
})

// Swaps must be savable before the server takes one: a missing or read-only volume stops it here, loudly.
try {
  await checkStorage()
} catch (error) {
  console.error(`swap storage is not writable: ${error instanceof Error ? error.message : error}`)
  process.exit(1)
}
await startWorker()

app.listen(PORT, HOST, (err) => {
  if (err) {
    console.error(`failed to listen on ${PORT}: ${err.message}`)
    process.exit(1)
  }
  console.log(`hashi mcp on http://${HOST}:${PORT}/mcp (${PRODUCTION ? 'production' : 'development'})`)
})
