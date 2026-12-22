import type { Adapter } from '@tronweb3/tronwallet-abstract-adapter'
import { WalletSignError } from '@/lib/bch/ask-wallet'
import { WALLET_RETURN_MS } from '@/lib/constants/limits'
import type { TronSide } from '@/lib/engine/outside-pay'
import { saidNo, wordsOf } from '@/lib/said-no'
import type { WalletIdentity } from './identity'
import { readStored, walletStore, writeStored } from './store'

/**
 * Tron wallets, each through the adapter the Tron team keeps for it (github.com/tronweb3/tronwallet-adapter). Reown's
 * Tron support is still new, so these are asked directly, and each one's code loads only when it is needed.
 *
 * The wallet the person chose is the only one listened to: TronLink and others say "connected" on every page of a site
 * they once approved.
 */

/** Icons are the ones each adapter carries. In the order they are offered. */
export const TRON_WALLETS = [
  { id: 'metamask', name: 'MetaMask', icon: '/wallets/metamask.svg', url: 'https://metamask.io', app: false },
  {
    id: 'tronlink',
    name: 'TronLink',
    icon: '/wallets/tronlink.png',
    url: 'https://www.tronlink.org',
    app: true,
  },
  { id: 'okx', name: 'OKX Wallet', icon: '/wallets/okx.svg', url: 'https://www.okx.com/web3', app: true },
  {
    id: 'trust',
    name: 'Trust Wallet',
    icon: '/wallets/trust.svg',
    url: 'https://trustwallet.com',
    app: true,
  },
  {
    id: 'bitget',
    name: 'Bitget Wallet',
    icon: '/wallets/bitget.svg',
    url: 'https://web3.bitget.com',
    app: true,
  },
  {
    id: 'tokenpocket',
    name: 'TokenPocket',
    icon: '/wallets/tokenpocket.svg',
    url: 'https://www.tokenpocket.pro',
    app: true,
  },
] as const satisfies readonly {
  id: string
  name: string
  icon: string
  url: string
  /** On a phone, a tap opens Hashi inside the wallet's own browser. */
  app: boolean
}[]
export type TronWallet = (typeof TRON_WALLETS)[number]
export type TronWalletId = TronWallet['id']

const CONFIG = { openUrlWhenWalletNotFound: false } as const
const LOAD: Record<TronWalletId, () => Promise<Adapter>> = {
  metamask: async () => {
    const { MetaMaskAdapter } = await import('@tronweb3/tronwallet-adapter-metamask-tron')
    return new MetaMaskAdapter({ ...CONFIG, openAppWithDeeplink: false })
  },
  tronlink: async () => {
    const { TronLinkAdapter } = await import('@tronweb3/tronwallet-adapter-tronlink')
    // Older versions do not announce themselves, and are looked for this long: five seconds unless told.
    return new TronLinkAdapter({ ...CONFIG, checkTimeout: 2_000 })
  },
  okx: async () => {
    const { OkxWalletAdapter } = await import('@tronweb3/tronwallet-adapter-okxwallet')
    return new OkxWalletAdapter(CONFIG)
  },
  trust: async () => {
    const { TrustAdapter } = await import('@tronweb3/tronwallet-adapter-trust')
    return new TrustAdapter(CONFIG)
  },
  bitget: async () => {
    const { BitKeepAdapter } = await import('@tronweb3/tronwallet-adapter-bitkeep')
    return new BitKeepAdapter(CONFIG)
  },
  tokenpocket: async () => {
    const { TokenPocketAdapter } = await import('@tronweb3/tronwallet-adapter-tokenpocket')
    return new TokenPocketAdapter(CONFIG)
  },
}

/** The wallet connected here, to bring back after a reload. */
const CONNECTED_KEY = 'hashi_tron_wallet'
/** The last one connected, listed first next time. */
const LAST_KEY = 'hashi_tron_last_wallet'

export interface TronState {
  chosen: TronWallet | undefined
  address: string | undefined
  returning: boolean
}

export const TRON_NONE: TronState = { chosen: undefined, address: undefined, returning: false }
const byId = (id: string | undefined) => TRON_WALLETS.find((w) => w.id === id)

/** A wallet from before the reload is "coming back" from the first moment, before its code has loaded. */
const before = typeof window === 'undefined' ? undefined : byId(readStored(CONNECTED_KEY))
export const tronStore = walletStore<TronState>(
  before ? { chosen: before, address: undefined, returning: true } : TRON_NONE,
)

const adapters = new Map<TronWalletId, Promise<Adapter>>()
/** The one adapter of each wallet that is listened to; asking again makes a second. */
const current = new Map<TronWalletId, Adapter>()

function adapterOf(id: TronWalletId): Promise<Adapter> {
  const known = adapters.get(id)
  if (known) return known
  const made = LOAD[id]().then((adapter) => {
    current.set(id, adapter)
    const sync = () => {
      if (tronStore.get().chosen?.id !== id || current.get(id) !== adapter) return
      const address = (adapter.connected && adapter.address) || undefined
      tronStore.set({ address, ...(address ? { returning: false } : {}) })
    }
    adapter.on('connect', sync)
    adapter.on('disconnect', sync)
    // MetaMask's adapter announces a switched account just before it takes it on.
    adapter.on('accountsChanged', () => queueMicrotask(sync))
    adapter.on('stateChanged', sync)
    adapter.on('readyStateChanged', sync)
    return adapter
  })
  // A failed download is tried again next time.
  made.catch(() => adapters.delete(id))
  adapters.set(id, made)
  return made
}

let restored = false

/** Brings back the wallet from before the reload, quietly: it is never asked anything, only listened to. */
export function restoreTron() {
  if (restored || !before) return
  restored = true
  const over = () => tronStore.set({ returning: false })
  setTimeout(over, WALLET_RETURN_MS)
  void adapterOf(before.id).then((adapter) => {
    if (tronStore.get().chosen?.id !== before.id) return
    if (adapter.connected && adapter.address) tronStore.set({ address: adapter.address, returning: false })
  }, over)
}

export function lastTronWallet(): TronWalletId | undefined {
  return byId(readStored(LAST_KEY))?.id
}

/** Which wallets this browser has, told one by one as each is found (or not, after two seconds). */
export function findTronWallets(found: (id: TronWalletId, installed: boolean) => void): () => void {
  let stopped = false
  for (const { id } of TRON_WALLETS)
    void adapterOf(id).then(
      (adapter) => {
        const tell = () => {
          if (!stopped && adapter.readyState !== 'Loading') found(id, adapter.readyState === 'Found')
        }
        adapter.on('readyStateChanged', tell)
        tell()
      },
      () => !stopped && found(id, false),
    )
  return () => {
    stopped = true
  }
}

/**
 * Asks, or asks again. An adapter shares its open question with whoever asks next, so one the wallet lost (its unlock
 * window closed, say) would never end: a second adapter asks afresh, and whichever is answered first is the one kept.
 */
async function askToConnect(id: TronWalletId): Promise<Adapter> {
  const first = await adapterOf(id)
  if (!first.connecting) {
    await first.connect()
    return first
  }
  adapters.delete(id)
  const second = await adapterOf(id)
  const answered = await Promise.race([
    first.connect().then(
      () => first,
      // Turned down or given up on: the second one decides.
      () => new Promise<never>(() => {}),
    ),
    second.connect().then(() => second),
  ])
  adapters.set(id, Promise.resolve(answered))
  current.set(id, answered)
  return answered
}

export interface TronProblem {
  why: 'missing' | 'cancelled' | 'other'
  message: string
}

/** Counts the asks: an answer to one the person has walked away from is not taken. */
let asks = 0

/** Asks a wallet to connect. Undefined once it has, `null` when another ask took over, else why it did not. */
export async function connectTron(wallet: TronWallet): Promise<TronProblem | null | undefined> {
  const ask = ++asks
  let adapter: Adapter
  try {
    adapter = await askToConnect(wallet.id)
  } catch (error) {
    if (ask !== asks) return null
    const words = wordsOf(error)
    if ((error as { name?: string }).name === 'WalletNotFoundError')
      return { why: 'missing', message: `${wallet.name} is not in this browser` }
    if (saidNo(error)) return { why: 'cancelled', message: 'Connection cancelled. Try again.' }
    if (/locked|no wallet account/i.test(words))
      return { why: 'other', message: `${wallet.name} is locked. Unlock it, then try again.` }
    if (/already|pending/i.test(words))
      return { why: 'other', message: `${wallet.name} is already asking. Open it and answer there.` }
    return { why: 'other', message: `${wallet.name} did not connect. Try again.` }
  }
  if (ask !== asks) return null
  if (!adapter.address)
    return { why: 'other', message: `${wallet.name} shared no Tron account. Add one there, then try again.` }
  const last = tronStore.get().chosen
  tronStore.set({ chosen: wallet, address: adapter.address, returning: false })
  writeStored(CONNECTED_KEY, wallet.id)
  writeStored(LAST_KEY, wallet.id)
  // The new wallet takes the place of the old one, on Tron only.
  if (last && last.id !== wallet.id) void drop(last.id)
  return undefined
}

/** Stops waiting for a wallet that has not answered. */
export function leaveTron() {
  asks++
}

async function drop(id: TronWalletId) {
  try {
    await (await adapterOf(id)).disconnect()
  } catch {
    // Hashi has let go of it either way.
  }
}

export function disconnectTron() {
  const { chosen } = tronStore.get()
  writeStored(CONNECTED_KEY, undefined)
  tronStore.set(TRON_NONE)
  if (chosen) void drop(chosen.id)
}

export function tronIdentity({ chosen }: TronState): WalletIdentity | undefined {
  return chosen && { name: chosen.name, icon: chosen.icon }
}

export function tronSide({ chosen, address }: TronState): TronSide | undefined {
  if (!chosen || !address) return undefined
  const { id, name } = chosen
  return {
    name,
    address,
    sign: async (transaction) => {
      try {
        const adapter = await adapterOf(id)
        // A copy: some wallets write into what they are given.
        const signed = await adapter.signTransaction(structuredClone(transaction) as never)
        const signature = signed.signature?.[0]
        if (!signature) throw new Error('no signature came back')
        return signature
      } catch (error) {
        // Nothing can have gone out: the wallet only signs, and Hashi sends.
        const words = wordsOf(error)
        if (saidNo(error))
          throw new WalletSignError('declined', `You declined in ${name}. Nothing was sent.`, words)
        throw new WalletSignError(
          'refused',
          `${name} could not sign this: ${words}. Nothing was sent.`,
          words,
        )
      }
    },
  }
}
