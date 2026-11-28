// Renders the web3icons marks hashi.cash uses (components/kit/logos.tsx, variant "branded") to SVG files for the
// card, from the main Hashi checkout's installed packages. Usage: node scripts/render-logos.mjs <hashi>/apps/web
import { realpathSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const pkg = realpathSync(join(process.argv[2], 'node_modules/@web3icons/react'))
const req = createRequire(join(pkg, 'package.json'))
const React = req('react')
const { renderToStaticMarkup } = req('react-dom/server')
const icons = await import(pathToFileURL(join(pkg, 'dist/index.js')).href)
const want = {
  usdc: 'TokenUSDC',
  usdt: 'TokenUSDT',
  bch: 'TokenBCH',
  ethereum: 'NetworkEthereum',
  base: 'NetworkBase',
  arbitrum: 'NetworkArbitrumOne',
  bitcoincash: 'NetworkBitcoinCash',
  near: 'NetworkNearProtocol',
  optimism: 'NetworkOptimism',
  avalanche: 'NetworkAvalanche',
  bsc: 'NetworkBinanceSmartChain',
  // The wallets the pay step names (WalletConnect pairs any of them).
  metamask: 'WalletMetamask',
  rainbow: 'WalletRainbow',
  trust: 'WalletTrust',
  coinbase: 'WalletCoinbase',
  walletconnect: 'WalletWalletConnect',
}
for (const [file, name] of Object.entries(want)) {
  const svg = renderToStaticMarkup(React.createElement(icons[name], { size: 64, variant: 'branded' }))
  await writeFile(new URL(`../assets/logos/${file}.svg`, import.meta.url), svg)
  console.log(file, svg.length)
}
