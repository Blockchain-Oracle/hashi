// The card's marks, from hashi.cash itself: every coin and network mark is copied from apps/web/public, and NEAR's and the
// wallets' are rendered from the web3icons package the site uses. `bitcoincash.svg` stays for cards opened before the
// networks' files were named by their keys. Usage: node scripts/render-logos.mjs [apps/web]
import { realpathSync } from 'node:fs'
import { copyFile, readdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const web = resolve(process.argv[2] ?? '../web')
for (const folder of ['tokens', 'networks']) {
  for (const file of await readdir(join(web, 'public', folder)))
    await copyFile(join(web, 'public', folder, file), new URL(`../assets/logos/${file}`, import.meta.url))
}

const pkg = realpathSync(join(web, 'node_modules/@web3icons/react'))
const req = createRequire(join(pkg, 'package.json'))
const React = req('react')
const { renderToStaticMarkup } = req('react-dom/server')
const icons = await import(pathToFileURL(join(pkg, 'dist/index.js')).href)
const want = {
  bitcoincash: 'NetworkBitcoinCash',
  near: 'NetworkNearProtocol',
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
