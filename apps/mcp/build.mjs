// Two bundles:
// - dist/: the card (and the local test host) as ES modules with code splitting: the wallet code (wagmi,
//   WalletConnect, hashi.cash's lib/evm/actions.ts) is its own chunk, loaded when a wallet is first needed.
// - dist-server/engine.mjs: Hashi's own engine (apps/web/lib: quotes, the runner, the swap contract, Electrum) and
//   the server-held WizardConnect pairing, for Node. Two browser-only modules are swapped for stubs: the wallet
//   actions (deposits are sent from the card, in the person's wallet) and IndexedDB (the server keeps files).
import { rmSync } from 'node:fs'
import { build } from 'esbuild'

const define = { 'process.env.NODE_ENV': '"production"' }
const here = (path) => new URL(path, import.meta.url).pathname
// Chunk names change with their contents: start empty so old chunks never pile up.
for (const dir of ['dist', 'dist-server']) rmSync(here(`./${dir}`), { recursive: true, force: true })

/**
 * hashi.cash's wallet actions (apps/web/lib/evm/actions.ts) run in the card as they are; only their `./appkit` import
 * becomes the card's WalletConnect config, since AppKit's modal can't open in a chat's sandbox.
 */
const cardShims = {
  name: 'card-shims',
  setup(b) {
    b.onResolve({ filter: /^\.\/appkit$/ }, (args) =>
      args.importer.endsWith('/lib/evm/actions.ts') ? { path: here('./card/wallets/appkit.ts') } : undefined,
    )
  },
}

await build({
  entryPoints: { card: 'card/card.ts', 'dev-host': 'card/dev-host.ts' },
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  outdir: 'dist',
  chunkNames: 'chunk-[hash]',
  // The card draws hashi.cash's own QR model (apps/web/lib/brand-qr.ts), whose qrcode-generator lives here.
  nodePaths: [here('./node_modules')],
  plugins: [cardShims],
  define: { ...define, global: 'globalThis' },
  logLevel: 'error',
})

/** apps/web imports that have no place on the server, swapped for stubs that say so if ever called. */
const serverStubs = {
  name: 'server-stubs',
  setup(b) {
    b.onResolve({ filter: /^@\/lib\/evm\/actions$/ }, () => ({ path: here('./engine/stubs/evm-actions.ts') }))
    b.onResolve({ filter: /^idb-keyval$/ }, () => ({ path: here('./engine/stubs/idb-keyval.ts') }))
  },
}

await build({
  entryPoints: { engine: 'engine/index.ts' },
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node24',
  outdir: 'dist-server',
  outExtension: { '.js': '.mjs' },
  nodePaths: [here('./node_modules')],
  plugins: [serverStubs],
  // libauth starts WebAssembly with top-level awaits across circular modules: bundled into one file it initialises
  // out of order, so it loads from node_modules as its own package (a runtime dependency).
  external: ['@bitauth/libauth'],
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  define,
  logLevel: 'error',
})
console.log('built dist/ and dist-server/')
