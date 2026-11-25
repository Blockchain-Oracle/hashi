// What the server tells the card (server.mjs cardHtml) and the timings it runs on.

declare global {
  interface Window {
    HASHI_CARD: { origin: string; lab: boolean; siteUrl: string; docsUrl: string; reownProjectId: string }
  }
}

/** The lab card (`/lab/mcp`) also reports each step to the server's test log; the public card reports nothing. */
export const { origin: SERVER, lab: LAB, docsUrl: DOCS, reownProjectId: REOWN_PROJECT_ID } = window.HASHI_CARD

export const logo = (name: string) => `${SERVER}/logos/${name}`
export const DOCS_ROUTES = `${DOCS}/docs/routes`

/** lib/constants/limits.ts QUOTE_REFETCH_MS: how often a shown quote refreshes. */
export const REFRESH_MS = 15_000
/** How often a running swap is read back from the server. */
export const WATCH_MS = 5_000
/** lib/engine/runner.ts GASLESS_VALIDITY_SECONDS */
export const GASLESS_VALIDITY_SECONDS = 1800
/** send-panel.tsx COPIED_MS */
export const COPIED_MS = 1600
/** A wallet pairing code stays open this long (the server keeps it for 15 minutes). */
export const PAIRING_TTL_MS = 10 * 60_000
export const PAIRING_POLL_MS = 2_000
/** How long a known WalletConnect session gets to come back before a new code is offered. */
export const RESTORE_TIMEOUT_MS = 4_000
/** A finished swap is still offered on the main view for an hour. */
export const RESUME_DONE_MS = 60 * 60_000
/** engine/swaps.ts SLIPPAGE_BPS, as review-dialog.tsx shows it. */
export const SLIPPAGE_TEXT = '1.00% slippage'
