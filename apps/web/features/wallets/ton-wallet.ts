import type { ConnectedWallet, PartialColorsSet, TonConnectUI } from '@tonconnect/ui'
import { tonAddress } from '@/lib/address'
import { WalletSignError } from '@/lib/bch/ask-wallet'
import { WALLET_RETURN_MS } from '@/lib/constants/limits'
import type { AskedSide } from '@/lib/engine/outside-pay'
import { env } from '@/lib/env'
import { saidNo, wordsOf } from '@/lib/said-no'
import { currentTheme, subscribeTheme, type Theme } from '@/lib/theme'
import { getTokenAccount } from '@/lib/ton/api'
import { gramPayment, tokenPayment } from '@/lib/ton/payment'
import { ACCENT, type WalletIdentity } from './identity'
import { readStored, walletStore } from './store'

/**
 * TON wallets through TON Connect, the way every TON wallet connects (docs.ton.org/ecosystem/ton-connect). Its library
 * brings its own window (~700 KB), so it loads with the first tap, or on a page where a wallet is coming back.
 */

/** Where TON Connect keeps its session: there is one when a wallet was connected before the reload. */
const SESSION_KEY = 'ton-connect-storage_bridge-connection'
/** TON's mainnet, as TON Connect numbers it. */
const MAINNET = '-239'

export interface TonState {
  address: string | undefined
  identity: WalletIdentity | undefined
  returning: boolean
}

export const TON_NONE: TonState = { address: undefined, identity: undefined, returning: false }
/** A wallet from before the reload is "coming back" from the first moment, before TON Connect has loaded. */
const before = typeof window !== 'undefined' && readStored(SESSION_KEY) !== undefined
export const tonStore = walletStore<TonState>({ ...TON_NONE, returning: before })

const palette = (theme: Theme): PartialColorsSet =>
  theme === 'dark'
    ? {
        accent: ACCENT.dark,
        connectButton: { background: ACCENT.dark, foreground: '#FFFFFF' },
        background: { primary: '#1B1A19', secondary: '#211F1E', segment: '#262423' },
        text: { primary: '#FFFAF5', secondary: '#A19D99' },
      }
    : {
        accent: ACCENT.light,
        connectButton: { background: ACCENT.light, foreground: '#FFFFFF' },
        background: { primary: '#FFFFFF', secondary: '#F2EFEB', segment: '#FFFFFF' },
        text: { primary: '#121111', secondary: '#6B6866' },
      }

const looks = (theme: Theme) => ({
  uiPreferences: {
    theme: (theme === 'dark' ? 'DARK' : 'LIGHT') as never,
    borderRadius: 'm' as const,
    colorsSet: { DARK: palette('dark'), LIGHT: palette('light') },
  },
})

/** The wallet itself reads this file, a phone's included, so on a local copy it has to live somewhere public. */
const manifestUrl = () =>
  env.NEXT_PUBLIC_TON_MANIFEST_URL ?? `${window.location.origin}/tonconnect-manifest.json`

function identityOf(wallet: ConnectedWallet): WalletIdentity {
  // A wallet missing from TON's public list comes without these.
  const { name = wallet.device.appName, imageUrl: icon }: { name?: string; imageUrl?: string } = wallet
  // Only for an app on this same phone; one that scanned the code is on another.
  const app =
    'universalLink' in wallet && wallet.openMethod && wallet.openMethod !== 'qrcode'
      ? wallet.universalLink
      : undefined
  return { name, ...(icon ? { icon } : {}), ...(app ? { app } : {}) }
}

let loading: Promise<TonConnectUI> | undefined
let onConnected: ((name: string) => void) | undefined
let onProblem: ((message: string) => void) | undefined

function load(): Promise<TonConnectUI> {
  loading ??= import('@tonconnect/ui').then(({ TonConnectUI }) => {
    const ui = new TonConnectUI({
      manifestUrl: manifestUrl(),
      language: 'en',
      analytics: { mode: 'off' },
      ...looks(currentTheme()),
    })
    ui.setConnectionNetwork(MAINNET)
    ui.onStatusChange(
      (wallet) => {
        const address = wallet ? tonAddress(wallet.account.address) : undefined
        if (!wallet || !address) return tonStore.set(TON_NONE)
        const identity = identityOf(wallet)
        const known = tonStore.get().identity
        tonStore.set({
          address,
          // The same wallet again: the same object, so nothing on screen redraws.
          identity: known?.name === identity.name && known.app === identity.app ? known : identity,
          returning: false,
        })
        onConnected?.(identity.name)
        onConnected = undefined
      },
      (error) => {
        // Its own window already says "declined"; this is for a wallet that could not go through with it.
        if (!saidNo(error)) onProblem?.('The TON wallet did not connect. Try again.')
      },
    )
    subscribeTheme(() => {
      ui.uiOptions = looks(currentTheme())
    })
    return ui
  })
  // A failed download is tried again next time.
  loading.catch(() => {
    loading = undefined
  })
  return loading
}

let restored = false

/** Brings back the wallet from before the reload. */
export function restoreTon() {
  if (restored || !before) return
  restored = true
  const over = () => tonStore.set({ returning: false })
  setTimeout(over, WALLET_RETURN_MS)
  void load()
    .then((ui) => ui.connectionRestored)
    .then((back) => {
      if (!back) over()
    }, over)
}

/** Fetches TON Connect's code ahead of the tap that needs it. */
export function prepareTon() {
  void import('@tonconnect/ui').catch(() => {})
}

/** Opens TON Connect's own window. */
export async function connectTon(on: {
  connected: (name: string) => void
  problem: (message: string) => void
}) {
  try {
    const ui = await load()
    // It keeps one wallet at a time, and refuses a second.
    if (ui.connected) await ui.disconnect()
    onConnected = on.connected
    onProblem = on.problem
    await ui.openModal()
  } catch {
    on.problem('TON Connect did not open. Try again.')
  }
}

export async function disconnectTon() {
  tonStore.set(TON_NONE)
  const ui = await load()
  if (ui.connected) await ui.disconnect()
}

export function tonSide({ address, identity }: TonState): AskedSide | undefined {
  if (!address) return undefined
  const name = identity?.name ?? 'Your TON wallet'
  const refused = (message: string, words?: string) => new WalletSignError('refused', message, words)
  return {
    name,
    address,
    send: async ({ token, to, amount, until }) => {
      const [ui, sdk] = await Promise.all([load(), import('@tonconnect/ui')])
      if (!ui.connected) throw refused(`${name} is not connected any more. Nothing was sent.`)
      let message = gramPayment(to, amount)
      if (token !== null) {
        const from = await getTokenAccount(address, token).catch((error: unknown) => {
          throw refused('TON did not answer. Try again in a moment. Nothing was sent.', wordsOf(error))
        })
        if (!from || from.balance < amount)
          throw refused(`${name} does not hold enough for this. Nothing was sent.`)
        message = tokenPayment({
          from: from.address,
          owner: address,
          to,
          amount,
          queryId: BigInt(Date.now()),
        })
      }
      try {
        await ui.sendTransaction(
          {
            validUntil: Math.floor(until / 1000),
            network: MAINNET as never,
            from: address,
            messages: [message],
          },
          // Hashi's own window says what to do; TON Connect's would sit on top of it.
          { modals: [], notifications: [] },
        )
        // The answer is the message, not the transaction it becomes: that one is read from the deposit address.
        return undefined
      } catch (error) {
        const words = wordsOf(error)
        if (error instanceof sdk.UserRejectsError)
          throw new WalletSignError('declined', `You declined in ${name}. Nothing was sent.`, words)
        if (
          [
            sdk.BadRequestError,
            sdk.MethodNotSupportedError,
            sdk.WalletNotConnectedError,
            sdk.WalletWrongNetworkError,
            sdk.WalletNotSupportFeatureError,
          ].some((kind) => error instanceof kind)
        )
          throw refused(`${name} could not take this payment. Nothing was sent.`, words)
        throw error
      }
    },
  }
}
