'use client'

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
import { toastManager } from '@/components/ui/toast'
import type { WalletKind } from '@/lib/constants/chains'
import type { DepositSides } from '@/lib/engine/runner'
import { FAMILY, type WalletIdentity } from './identity'
import { ReownWalletsProvider, useReownWallets } from './reown-wallets'
import { connectTon, disconnectTon, restoreTon, TON_NONE, tonSide, tonStore } from './ton-wallet'
import { TronConnectDialog } from './tron-connect-dialog'
import { disconnectTron, restoreTron, TRON_NONE, tronIdentity, tronSide, tronStore } from './tron-wallet'

type PerWallet<T> = Partial<Record<WalletKind, T>>

/**
 * Every wallet outside Bitcoin Cash: one per family, side by side. Connecting or dropping one never touches another.
 * EVM, Solana and Bitcoin come through Reown; Tron and TON each through their own network's way.
 */
export interface OutsideWallets {
  /** Whether this family can be connected at all: Reown's need a project ID. */
  enabled: Record<WalletKind, boolean>
  /** The account of each connected wallet. */
  addresses: PerWallet<string>
  /** The page is not running yet (first paint), so whether a wallet is coming back is not known. */
  checking: boolean
  /** Connected before this page opened, and still coming back: say so, never "connect". */
  returning: PerWallet<boolean>
  /** The wallet behind each address: "MetaMask" and its icon. */
  identity: PerWallet<WalletIdentity>
  connect: (kind: WalletKind) => void
  disconnect: (kind: WalletKind) => void
  /** What each connected wallet can be asked for when a swap is paid from its network. */
  sides: Omit<DepositSides, 'bch'>
}

const OutsideContext = createContext<OutsideWallets | undefined>(undefined)

export function OutsideWalletsProvider({ children }: { children: ReactNode }) {
  return (
    <ReownWalletsProvider>
      <Together>{children}</Together>
    </ReownWalletsProvider>
  )
}

const never = () => () => {}

function connected(kind: WalletKind, name: string) {
  toastManager.add({
    type: 'success',
    title: `${FAMILY[kind]} wallet connected`,
    description: `${name} is ready.`,
  })
}

function Together({ children }: { children: ReactNode }) {
  const reown = useReownWallets()
  const tron = useSyncExternalStore(tronStore.subscribe, tronStore.get, () => TRON_NONE)
  const ton = useSyncExternalStore(tonStore.subscribe, tonStore.get, () => TON_NONE)
  const checking = useSyncExternalStore(
    never,
    () => false,
    () => true,
  )
  const [pickingTron, setPickingTron] = useState(false)

  useEffect(() => {
    restoreTron()
    restoreTon()
  }, [])

  const { connect: connectReown, disconnect: disconnectReown } = reown
  const connect = useCallback(
    (kind: WalletKind) => {
      if (kind === 'tron') setPickingTron(true)
      else if (kind === 'ton')
        void connectTon({
          connected: (name) => connected('ton', name),
          problem: (title) => toastManager.add({ type: 'error', title }),
        })
      else connectReown(kind)
    },
    [connectReown],
  )
  const disconnect = useCallback(
    (kind: WalletKind) => {
      if (kind === 'tron') disconnectTron()
      else if (kind === 'ton') void disconnectTon()
      else disconnectReown(kind)
    },
    [disconnectReown],
  )

  const value = useMemo<OutsideWallets>(() => {
    const tronWallet = tronIdentity(tron)
    return {
      enabled: { evm: reown.enabled, solana: reown.enabled, bitcoin: reown.enabled, tron: true, ton: true },
      addresses: {
        ...reown.addresses,
        ...(tron.address ? { tron: tron.address } : {}),
        ...(ton.address ? { ton: ton.address } : {}),
      },
      checking,
      returning: { ...reown.returning, tron: tron.returning, ton: ton.returning },
      identity: {
        ...reown.identity,
        ...(tronWallet ? { tron: tronWallet } : {}),
        ...(ton.identity ? { ton: ton.identity } : {}),
      },
      connect,
      disconnect,
      sides: {
        solana: { send: reown.sendSolana },
        tron: tronSide(tron),
        ton: tonSide(ton),
        bitcoin: reown.bitcoin,
      },
    }
  }, [reown, tron, ton, checking, connect, disconnect])

  return (
    <OutsideContext.Provider value={value}>
      {children}
      <TronConnectDialog
        open={pickingTron}
        onOpenChange={setPickingTron}
        onConnected={(wallet) => connected('tron', wallet.name)}
      />
    </OutsideContext.Provider>
  )
}

export function useOutsideWallets(): OutsideWallets {
  const wallets = useContext(OutsideContext)
  if (!wallets) throw new Error('useOutsideWallets needs OutsideWalletsProvider')
  return wallets
}
