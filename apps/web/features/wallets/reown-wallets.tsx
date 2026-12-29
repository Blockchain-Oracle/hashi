'use client'

import {
  createAppKit,
  useAppKit,
  useAppKitAccount,
  useAppKitProvider,
  useDisconnect,
  useWalletInfo,
} from '@reown/appkit/react'
import type { BitcoinConnector } from '@reown/appkit-adapter-bitcoin'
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
import { WalletSignError } from '@/lib/bch/ask-wallet'
import { WALLET_RETURN_MS } from '@/lib/constants/limits'
import type { BitcoinSide } from '@/lib/engine/outside-pay'
import { env } from '@/lib/env'
import {
  type AppKitAdapters,
  appkitNetworks,
  bitcoinAdapter,
  reownProjectId,
  solanaAdapter,
  wagmiAdapter,
} from '@/lib/evm/appkit'
import { appIconUrl } from '@/lib/links'
import { wordsOf } from '@/lib/said-no'
import { solanaTransferTransaction } from '@/lib/solana/transfer'
import { currentTheme } from '@/lib/theme'
import { bitcoinSide, followAccount, paymentAddress } from './bitcoin-wallet'
import { ACCENT, type WalletIdentity } from './identity'

/**
 * EVM, Solana and Bitcoin wallets through Reown AppKit (WalletConnect plus browser wallets). `createAppKit` may run only
 * once per page, so it runs here at module load, as Reown's Next.js guide does. Email and social logins, AppKit's
 * own swap and on-ramp screens, and analytics are off: Hashi connects self-custody wallets and keeps every flow on
 * its own pages.
 */
const appKit =
  reownProjectId && wagmiAdapter && solanaAdapter && bitcoinAdapter
    ? createAppKit({
        adapters: [wagmiAdapter, solanaAdapter, bitcoinAdapter] as unknown as AppKitAdapters,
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

/** The wallet families Reown connects, and what it calls each. */
const NAMESPACE = { evm: 'eip155', solana: 'solana', bitcoin: 'bip122' } as const
export type ReownKind = keyof typeof NAMESPACE

export interface SolanaTransfer {
  /** Null sends SOL itself. */
  mint: string | null
  to: string
  amount: bigint
  decimals: number
}

export interface ReownWallets {
  /** False until a Reown project ID is set: there is no AppKit without one. */
  enabled: boolean
  addresses: Partial<Record<ReownKind, string>>
  /** The page is not running yet (first paint), so whether a wallet is coming back is not known. */
  checking: boolean
  /** Connected before this page opened, and still coming back: say so, never "connect". */
  returning: Partial<Record<ReownKind, boolean>>
  /** The wallet behind each address: "MetaMask" and its icon. */
  identity: Partial<Record<ReownKind, WalletIdentity>>
  connect: (kind: ReownKind) => void
  disconnect: (kind: ReownKind) => void
  /** Sends SOL, USDC or USDT from the connected Solana wallet (one approval); resolves to the transaction signature. */
  sendSolana: (transfer: SolanaTransfer) => Promise<string>
  /** Pays from the connected Bitcoin wallet. */
  bitcoin: BitcoinSide | undefined
}

const DISABLED: ReownWallets = {
  enabled: false,
  addresses: {},
  checking: false,
  returning: {},
  identity: {},
  connect: () => {},
  disconnect: () => {},
  sendSolana: () => Promise.reject(new Error('Wallets are not set up')),
  bitcoin: undefined,
}

const ReownContext = createContext<ReownWallets>(DISABLED)

export function ReownWalletsProvider({ children }: { children: ReactNode }) {
  if (!wagmiAdapter) return <ReownContext.Provider value={DISABLED}>{children}</ReownContext.Provider>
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
function useReturning(kind: ReownKind, account: { isConnected: boolean; status?: string | undefined }) {
  const had = useSyncExternalStore(
    never,
    () => HAD_WALLET,
    () => NONE,
  ).includes(NAMESPACE[kind])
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
  const btc = useAppKitAccount({ namespace: 'bip122' })
  const checking = useSyncExternalStore(never, no, yes)
  const evmReturning = useReturning('evm', evm)
  const solReturning = useReturning('solana', sol)
  const btcReturning = useReturning('bitcoin', btc)
  const { walletInfo: evmInfo } = useWalletInfo('eip155')
  const { walletInfo: solInfo } = useWalletInfo('solana')
  const { walletInfo: btcInfo } = useWalletInfo('bip122')
  const { open } = useAppKit()
  const { disconnect } = useDisconnect()

  // Reown's documented Solana pattern: AppKit's connection plus the wallet provider for the solana namespace.
  const { connection } = useAppKitConnection()
  const { walletProvider: solanaProvider } = useAppKitProvider<SolanaProvider>('solana')
  const solanaOwner = sol.isConnected ? sol.address : undefined
  const sendSolana = useCallback(
    async (transfer: SolanaTransfer) => {
      if (!solanaProvider || !connection || !solanaOwner)
        throw new WalletSignError('refused', 'Connect a Solana wallet first')
      const transaction = await solanaTransferTransaction({
        connection,
        owner: solanaOwner,
        ...transfer,
      }).catch((error: unknown) => {
        // Before the wallet is asked, so nothing can have been sent.
        throw new WalletSignError('refused', wordsOf(error))
      })
      const result: unknown = await solanaProvider.signAndSendTransaction(transaction)
      // Most wallets answer with the signature; Coinbase's wraps it in an object.
      return typeof result === 'string' ? result : (result as { signature: string }).signature
    },
    [solanaProvider, connection, solanaOwner],
  )
  const { walletProvider: bitcoinProvider } = useAppKitProvider<BitcoinConnector>('bip122')
  useEffect(() => followAccount(bitcoinProvider), [bitcoinProvider])
  const btcShown = btc.isConnected ? btc.address : undefined
  const btcAddress = paymentAddress(btcShown, btc.allAccounts)

  const identity = useMemo<ReownWallets['identity']>(() => {
    const [evm, solana, bitcoin] = [identityOf(evmInfo), identityOf(solInfo), identityOf(btcInfo)]
    return { ...(evm ? { evm } : {}), ...(solana ? { solana } : {}), ...(bitcoin ? { bitcoin } : {}) }
  }, [evmInfo, solInfo, btcInfo])
  const evmAddress = evm.isConnected ? evm.address : undefined
  const bitcoinName = identity.bitcoin?.name ?? 'Your Bitcoin wallet'
  const value = useMemo<ReownWallets>(
    () => ({
      enabled: true,
      addresses: {
        ...(evmAddress ? { evm: evmAddress } : {}),
        ...(solanaOwner ? { solana: solanaOwner } : {}),
        ...(btcAddress ? { bitcoin: btcAddress } : {}),
      },
      checking,
      returning: {
        evm: evmReturning,
        solana: solReturning,
        bitcoin: btcReturning,
      },
      identity,
      connect: (kind) => void open({ view: 'Connect', namespace: NAMESPACE[kind] }),
      disconnect: (kind) => void disconnect({ namespace: NAMESPACE[kind] }),
      sendSolana,
      bitcoin:
        bitcoinProvider && btcAddress
          ? bitcoinSide(bitcoinProvider, btcAddress, bitcoinName, btcShown)
          : undefined,
    }),
    [
      evmAddress,
      solanaOwner,
      btcAddress,
      btcShown,
      checking,
      evmReturning,
      solReturning,
      btcReturning,
      identity,
      open,
      disconnect,
      sendSolana,
      bitcoinProvider,
      bitcoinName,
    ],
  )
  return <ReownContext.Provider value={value}>{children}</ReownContext.Provider>
}

export function useReownWallets(): ReownWallets {
  return useContext(ReownContext)
}
