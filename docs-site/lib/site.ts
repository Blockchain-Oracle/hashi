/** The docs site's own constants: where things live, and the words used everywhere. */

/**
 * Where the app and the docs are served, read at build time (the Docker build's arguments, the same names the app
 * uses), so a deploy on a temporary address links to itself. hashi.cash by default.
 */
const APP_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://hashi.cash"
const DOCS_URL = process.env.NEXT_PUBLIC_DOCS_URL || "https://docs.hashi.cash"

export const SITE = {
  name: "Hashi",
  title: "Hashi docs",
  /** 橋: bridge. */
  kanji: "橋",
  meaning: "bridge",
  tagline: "Dollars in, dollars out.",
  description:
    "Hashi brings USDC, USDT, ETH, SOL, BTC and more from twelve networks to Bitcoin Cash as PUSD, MUSD or BCH, and back, through NEAR Intents, THORChain and Cauldron, with every route priced and every fee shown before you approve in your own wallet.",
  url: DOCS_URL,
  app: APP_URL,
  swap: `${APP_URL}/swap`,
  repo: "https://github.com/Blockchain-Oracle/hashi",
} as const

/**
 * Hashi's CashTokens address, shown on the bounty page. The QR image is drawn from this address by
 * `.github/assets/qr/qr.mts`, the same drawing as the README's: run it again if the address changes.
 */
export const CASHTOKENS = {
  address: "bitcoincash:zrrac20n7tmqwysz2l6aqxyw5w6npqv9pssndrqjnh",
  qr: "/cashtokens-qr.svg",
} as const

/** Where the docs start, and the first page of each section (the top tabs). */
export const DOCS = {
  base: "/docs",
  start: "/docs/guide",
  routes: "/docs/routes",
  bch: "/docs/bitcoin-cash",
  build: "/docs/build",
} as const

/** Link previews: one size for every page. */
export const OG = { width: 1200, height: 630 } as const
