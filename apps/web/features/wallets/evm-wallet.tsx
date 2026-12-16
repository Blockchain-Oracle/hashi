'use client'

import {
  createAppKit,
  useAppKit,
  useAppKitAccount,
  useAppKitProvider,
  useDisconnect,
  useWalletInfo,
} from '@reown/appkit/react'
import { type Provider as SolanaProvider, useAppKitConnection } from '@reown/appkit-adapter-solana/react'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react'
import { WagmiProvider } from 'wagmi'
import { useTheme } from '@/components/shell/use-theme'
import type { WalletKind } from '@/lib/constants/chains'
import { WALLET_RETURN_MS } from '@/lib/constants/limits'
import { env } from '@/lib/env'
import {
  type AppKitAdapters,
  appkitNetworks,
  reownProjectId,
  solanaAdapter,
  wagmiAdapter,
} from '@/lib/evm/appkit'
import { appIconUrl } from '@/lib/links'
import { solanaTransferTransaction } from '@/lib/solana/transfer'
import { currentTheme } from '@/lib/theme'

/** Hashi's vermilion in each theme (the dark one is lifted for contrast on ink). */
const ACCENT = { light: '#FF2F00', dark: '#FF4419' } as const

/**
 * EVM and Solana wallets through Reown AppKit (WalletConnect plus browser wallets). `createAppKit` may run only
 * once per page, so it runs here at module load, as Reown's Next.js guide does. Email and social logins, AppKit's
 * own swap and on-ramp screens, and analytics are off: Hashi connects self-custody wallets and keeps every flow on
 * its own pages.
 */
const appKit =
  reownProjectId && wagmiAdapter && solanaAdapter
    ? createAppKit({
        adapters: [wagmiAdapter, solanaAdapter] as unknown as AppKitAdapters,
        networks: appkitNetworks,
        projectId: reownProjectId,
        metadata: {
          name: 'Hashi',
          description: 'Coins from any chain to Bitcoin Cash, and back.',
          url: typeof window === 'undefined' ? env.NEXT_PUBLIC_SITE_URL : window.location.origin,
          // Shown by the wallet on its connect and approve screens, so it must be a full URL.
          icons: [appIconUrl()],
        },
        features: {
          analytics: false,
          email: false,
          socials: false,
          swaps: false,
          onramp: false,
          history: false,
        },
        themeMode: currentTheme(),
        themeVariables: {
          '--w3m-accent': ACCENT[currentTheme()],
          '--w3m-font-family': 'var(--font-figtree), system-ui, sans-serif',
          '--w3m-border-radius-master': '3px',
        },
      })
    : undefined

export type EvmNamespace = 'eip155' | 'solana'

/** What Reown calls each wallet family. */
export const NAMESPACE: Record<WalletKind, EvmNamespace> = { evm: 'eip155', solana: 'solana' }

export interface SolanaTransfer {
  /** Null sends SOL itself. */
  mint: string | null
  to: string
  amount: bigint
  decimals: number
}

/** What a connected wallet calls itself, with its own icon. */
export interface WalletIdentity {
  name: string
  icon?: string
  /** Paired with a phone: Reown keeps one such pairing for every network, and ending it ends them all. */
  phone?: boolean
  /** The link that brings that phone's wallet app to the front. */
  app?: string
}

interface EvmWallet {
  /** False until a Reown project ID is set: there is no AppKit without one. */
  enabled: boolean
  evmAddress: string | undefined
  solanaAddress: string | undefined
  /** The page is not running yet (first paint), so whether a wallet is coming back is not known. */
  checking: boolean
  /** Connected before this page opened, and still coming back: say so, never "connect". */
  returning: Partial<Record<WalletKind, boolean>>
  /** The wallet behind each address: "MetaMask" and its icon. */
  identity: Partial<Record<WalletKind, WalletIdentity>>
  connect: (namespace: EvmNamespace) => void
  disconnect: (namespace: EvmNamespace) => void
  /** Sends SOL, USDC or USDT from the connected Solana wallet (one approval); resolves to the transaction signature. */
  sendSolana: (transfer: SolanaTransfer) => Promise<string>
}

const DISABLED: EvmWallet = {
  enabled: false,
  evmAddress: undefined,
  solanaAddress: undefined,
  checking: false,
  returning: {},
  identity: {},
  connect: () => {},
  disconnect: () => {},
  sendSolana: () => Promise.reject(new Error('Wallets are not set up')),
}

const EvmWalletContext = createContext<EvmWallet>(DISABLED)

export function EvmWalletProvider({ children }: { children: ReactNode }) {
  if (!wagmiAdapter) return <EvmWalletContext.Provider value={DISABLED}>{children}</EvmWalletContext.Provider>
  return (
    <WagmiProvider config={wagmiAdapter.wagmiConfig}>
      <AccountBridge>{children}</AccountBridge>
    </WagmiProvider>
  )
}

function identityOf(
  info:
    | { name?: string; icon?: string; type?: string; redirect?: { native?: string; universal?: string } }
    | undefined,
): WalletIdentity | undefined {
  if (!info?.name) return undefined
  const app = info.redirect?.universal || info.redirect?.native
  return {
    name: info.name,
    ...(info.icon ? { icon: info.icon } : {}),
    ...(info.type === 'WALLET_CONNECT' ? { phone: true, ...(app ? { app } : {}) } : {}),
  }
}

/** The networks that had a wallet when this page opened, from Reown's own note (it edits the note as it goes). */
const NONE: readonly string[] = []
const HAD_WALLET = readHadWallet()

function readHadWallet(): readonly string[] {
  if (typeof window === 'undefined') return NONE
  try {
    return window.localStorage.getItem('@appkit/connected_namespaces')?.split(',') ?? NONE
  } catch {
    return NONE
  }
}

const never = () => () => {}
const yes = () => true
const no = () => false

/**
 * Whether a wallet from before the reload is still on its way back. Reown calls every network "connecting" while it
 * starts, wallet or not, and on a slow connection that lasts many seconds. It is over for good once the wallet answers,
 * turns out to be gone, or takes too long: a later "connecting" is the person connecting one.
 */
function useReturning(
  namespace: EvmNamespace,
  account: { isConnected: boolean; status?: string | undefined },
) {
  const had = useSyncExternalStore(
    never,
    () => HAD_WALLET,
    () => NONE,
  ).includes(namespace)
  const [over, setOver] = useState(false)
  const settled = account.isConnected || account.status === 'disconnected'
  useEffect(() => {
    if (over) return
    const timer = setTimeout(() => setOver(true), settled ? 0 : WALLET_RETURN_MS)
    return () => clearTimeout(timer)
  }, [settled, over])
  return had && !over && !settled
}

/** Reads AppKit's accounts once, for the whole app; rendered only when AppKit exists. */
function AccountBridge({ children }: { children: ReactNode }) {
  // AppKit's modal follows Hashi's light/dark switch, set once per change through the AppKit instance itself.
  // (`useAppKitTheme()` hands back new setter functions on every render; an effect keyed on them re-ran forever,
  // and each run rewrote AppKit's <style> tags: ~1,300 style rewrites a second, which froze the page.)
  const theme = useTheme()
  useEffect(() => {
    appKit?.setThemeMode(theme)
    appKit?.setThemeVariables({ '--w3m-accent': ACCENT[theme] })
  }, [theme])

  const evm = useAppKitAccount({ namespace: 'eip155' })
  const sol = useAppKitAccount({ namespace: 'solana' })
  const checking = useSyncExternalStore(never, no, yes)
  const evmReturning = useReturning('eip155', evm)
  const solReturning = useReturning('solana', sol)
  const { walletInfo: evmInfo } = useWalletInfo('eip155')
  const { walletInfo: solInfo } = useWalletInfo('solana')
  const { open } = useAppKit()
  const { disconnect } = useDisconnect()

  // Reown's documented Solana pattern: AppKit's connection plus the wallet provider for the solana namespace.
  const { connection } = useAppKitConnection()
  const { walletProvider: solanaProvider } = useAppKitProvider<SolanaProvider>('solana')
  const solanaOwner = sol.isConnected ? sol.address : undefined
  const sendSolana = useCallback(
    async (transfer: SolanaTransfer) => {
      if (!solanaProvider || !connection || !solanaOwner) throw new Error('Connect a Solana wallet first')
      const transaction = await solanaTransferTransaction({ connection, owner: solanaOwner, ...transfer })
      const result: unknown = await solanaProvider.signAndSendTransaction(transaction)
      // Most wallets answer with the signature; Coinbase's wraps it in an object.
      return typeof result === 'string' ? result : (result as { signature: string }).signature
    },
    [solanaProvider, connection, solanaOwner],
  )
  const identity = useMemo<EvmWallet['identity']>(() => {
    const [evm, solana] = [identityOf(evmInfo), identityOf(solInfo)]
    return { ...(evm ? { evm } : {}), ...(solana ? { solana } : {}) }
  }, [evmInfo, solInfo])
  const value = useMemo<EvmWallet>(
    () => ({
      enabled: true,
      evmAddress: evm.isConnected ? evm.address : undefined,
      solanaAddress: sol.isConnected ? sol.address : undefined,
      checking,
      returning: { evm: evmReturning, solana: solReturning },
      identity,
      connect: (namespace) => void open({ view: 'Connect', namespace }),
      disconnect: (namespace) => void disconnect({ namespace }),
      sendSolana,
    }),
    [
      evm.isConnected,
      evm.address,
      sol.isConnected,
      sol.address,
      checking,
      evmReturning,
      solReturning,
      identity,
      open,
      disconnect,
      sendSolana,
    ],
  )
  return <EvmWalletContext.Provider value={value}>{children}</EvmWalletContext.Provider>
}

export function useEvmWallet(): EvmWallet {
  return useContext(EvmWalletContext)
}
