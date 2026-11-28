'use client'

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { type UseWizardConnectResult, useWizardConnect } from '@wizardconnect/react'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { toastManager } from '@/components/ui/toast'
import { holdRelay } from '@/lib/bch/ask-wallet'
import { subscribeAddress } from '@/lib/bch/electrum'
import { scanWallet, type WalletAddress, type WalletScan } from '@/lib/bch/wallet'
import { appIconUrl } from '@/lib/links'
import { BchConnectDialog } from './bch-connect-dialog'

/**
 * The Bitcoin Cash wallet, over WizardConnect (BLAZE's required connection). The session is kept in localStorage,
 * so a returning visitor reconnects without scanning a QR again. Its own storage key keeps it apart from other
 * WizardConnect dapps on the same browser.
 *
 * After a refresh the hook rebuilds the session from storage, but only in an effect after the first render: until
 * then it reports no wallet at all. Hashi reads the stored session itself on the first render, so a returning wallet
 * reads "Reconnecting" (never "Connect a wallet") while that happens. The hook's state then stays "connecting" or
 * "reconnecting", never "connected": on a reconnect the dapp tells the wallet it already knows it, so no new "wallet
 * ready" arrives. That is still a paired wallet, so `paired` counts it, and its addresses and coins show at once.
 *
 * A stored session outlives the wallet's own: a wallet can remove the connection while no Hashi tab is open, and the
 * hook would restore it forever. A live wallet answers the dapp's ping every 10 seconds, so a paired wallet that sent
 * nothing for QUIET_MS is not answering, and the page offers Pair again instead of acting connected.
 */

const SESSION_KEY = 'hashi-wizardconnect'
/** A paired wallet that sent nothing (not even its answer to the 10-second ping) for this long is not answering. */
const QUIET_MS = 25_000
const QUIET_CHECK_MS = 3_000
/** How long a stored session may take to come back before the page stops saying "Reconnecting". */
const RESTORE_GRACE_MS = 10_000
/** Dropping a dead session waits on its relay; past this, the stored session is cleared by hand. */
const REPAIR_TIMEOUT_MS = 4_000

/** The hook's own rule for restoring (loadSession plus a wallet key): only such a session ever comes back. */
function hasStoredSession(): boolean {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    if (raw === null) return false
    const stored = JSON.parse(raw) as { privateKey?: unknown; secret?: unknown; walletPublicKey?: unknown }
    return Boolean(stored.privateKey && stored.secret && stored.walletPublicKey)
  } catch {
    return false
  }
}
const noSubscription = () => () => {}

interface BchWallet {
  wc: UseWizardConnectResult
  /** A wallet is paired and has shared its keys: connected now, or a stored session restored after a refresh. */
  paired: boolean
  /**
   * The wallet answered the pairing but has not shared its keys yet: it is asking the person to approve Hashi.
   * Selene does this: its first answer carries no keys, and they follow once the person taps Connect there.
   */
  approving: boolean
  /** The server's render and the hydration after it: whether a wallet is coming back is not known yet. */
  checking: boolean
  /** A stored session is coming back after a refresh: say "Reconnecting", never ask to connect. */
  restoring: boolean
  /** Paired and heard from lately; false once a paired wallet stopped answering (closed, asleep, or removed Hashi). */
  answering: boolean
  /** Drops a session that is not answering and opens a fresh pairing (a new code). */
  repair: () => void
  /** Addresses and coins, refreshed whenever any of them changes on chain. */
  scan: ReturnType<typeof useQuery<WalletScan>>
  /** The wallet's first receive address: where bridged BCH (q…) and PUSD/MUSD (z…) land. */
  receive: WalletAddress | undefined
  /** Opens the WizardConnect dialog (QR on a computer, the wallet app on a phone). */
  openConnect: () => void
}

const BchWalletContext = createContext<BchWallet | null>(null)

type Manager = NonNullable<UseWizardConnectResult['manager']>

/** Which keys the wallet has shared: both chains the scan reads, so a change to either is a different scan. */
function keysIdOf(manager: Manager | null) {
  const paths = manager?.getSessionPaths() ?? []
  return `${paths.find((path) => path.name === 'receive')?.xpub}:${paths.find((path) => path.name === 'change')?.xpub}`
}

export function BchWalletProvider({ children }: { children: ReactNode }) {
  // The wallet shows the icon on its own screen, so it is a full URL, not a path on this site.
  const wc = useWizardConnect({
    dappName: 'Hashi',
    dappIcon: appIconUrl(),
    sessionKey: SESSION_KEY,
  })
  const { manager, state } = wc
  // A restored session: a manager rebuilt from storage, with no pairing code (only a new pairing shows one).
  const resuming = manager !== null && (state === 'reconnecting' || (state === 'connecting' && !wc.uri))

  // Every wallet_ready replaces the wallet's keys inside the manager, but the hook only sets the same "connected"
  // again, so React never hears of new keys. Selene's first wallet_ready carries none (it asks the person to approve
  // Hashi first) and its second carries them: Hashi kept the empty first answer, called the wallet paired with no
  // address, and showed "Reading your wallet…" until a refresh. Counting wallet_ready reads the keys again each time.
  const [keysSeen, setKeysSeen] = useState(0)
  useEffect(() => {
    if (!manager) return
    const sent = () => setKeysSeen((count) => count + 1)
    manager.on('walletready', sent)
    return () => {
      manager.off('walletready', sent)
    }
  }, [manager])
  // A receive key Hashi can derive addresses from (a path whose xpub does not decode stays listed by the library).
  // biome-ignore lint/correctness/useExhaustiveDependencies: keysSeen and state mark when the manager's keys changed
  const keys = useMemo(() => {
    const paths = manager?.getSessionPaths() ?? []
    const receive = paths.find((path) => path.name === 'receive')
    return {
      receive,
      // The scan reads both chains: a wallet whose change key changed is a different scan too.
      id: keysIdOf(manager),
      usable: receive !== undefined && manager?.getPubkey(0, 0n) !== undefined,
    }
  }, [manager, keysSeen, state])
  // Paired means Hashi holds keys it can use. A wallet "connected" without them is still asking its person.
  const paired = manager !== null && keys.usable && (state === 'connected' || resuming)
  const approving = manager !== null && state === 'connected' && !keys.usable
  // The wallet shared a receive key Hashi cannot read: waiting would never end, so the dialog says so.
  const unreadableKeys = approving && keys.receive !== undefined

  // Before the hook's restore runs, the stored session tells whether a wallet is coming back. The server cannot see
  // localStorage, so its render (and the hydration that reuses it) says null: not known yet, and nothing asks to
  // connect until the browser has looked.
  const stored = useSyncExternalStore(noSubscription, hasStoredSession, () => null)
  const checking = stored === null
  const [graceOver, setGraceOver] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setGraceOver(true), RESTORE_GRACE_MS)
    return () => clearTimeout(timer)
  }, [])
  // Only a stored session coming back: a new pairing (it has a code) stores its keys too, and must not read as one.
  const restoring =
    !paired && stored === true && !graceOver && state !== 'disconnected' && !wc.error && !wc.uri && !approving

  // Liveness: every message from the wallet (its pong, its keys, a signature) counts as hearing from it.
  const heardAt = useRef(Date.now())
  const [quiet, setQuiet] = useState(false)
  useEffect(() => {
    if (!manager) return
    heardAt.current = Date.now()
    setQuiet(false)
    const heard = () => {
      heardAt.current = Date.now()
      setQuiet(false)
    }
    manager.on('messagereceived', heard)
    return () => {
      manager.off('messagereceived', heard)
    }
  }, [manager])
  // The relay closes while the tab is hidden (and reopens when it shows), so no ping is answered then: a hidden tab
  // is never judged, and coming back gives the wallet a fresh window (someone who just approved in their wallet
  // returns to Hashi and must not read "not answering").
  useEffect(() => {
    const check = setInterval(() => {
      if (document.visibilityState === 'visible') setQuiet(Date.now() - heardAt.current > QUIET_MS)
    }, QUIET_CHECK_MS)
    const shown = () => {
      if (document.visibilityState !== 'visible') return
      heardAt.current = Date.now()
      setQuiet(false)
    }
    document.addEventListener('visibilitychange', shown)
    return () => {
      clearInterval(check)
      document.removeEventListener('visibilitychange', shown)
    }
  }, [])
  const answering = paired && !quiet

  // The receive xpub identifies the wallet; a different wallet means a different scan.
  const walletId = paired ? keys.id : 'none'
  const queryClient = useQueryClient()

  const scan = useQuery({
    queryKey: ['bch-wallet', 'scan', walletId],
    // A scan reads keys from the live manager: if the wallet sent other keys meanwhile (a reconnect's empty answer,
    // say), its result belongs to neither, so it is thrown away and read again.
    queryFn: async () => {
      const before = keysIdOf(manager)
      const result = await scanWallet(manager as Manager)
      if (keysIdOf(manager) !== before) throw new Error('The wallet sent new keys while it was being read')
      return result
    },
    enabled: paired,
    staleTime: 60_000,
  })

  // Follow every address with history: a payment in or out refreshes the scan within seconds.
  const watched = useMemo(() => scan.data?.addresses.map((a) => a.plain) ?? [], [scan.data])
  useEffect(() => {
    if (!watched.length) return
    let cancelled = false
    const stops: (() => void)[] = []
    const refresh = () => void queryClient.invalidateQueries({ queryKey: ['bch-wallet', 'scan', walletId] })
    for (const address of watched) {
      void subscribeAddress(address, refresh).then((stop) => (cancelled ? stop() : stops.push(stop)))
    }
    return () => {
      cancelled = true
      for (const stop of stops) stop()
    }
  }, [watched, walletId, queryClient])

  const [connectOpen, setConnectOpen] = useState(false)

  // Pairing on a phone opens the wallet app, which hides this page, and WizardConnect closes its relay whenever the
  // page is hidden. Kept open while the pairing dialog is, the wallet's answer (and Selene's keys once the person
  // approves) arrive at once instead of waiting for the page to show again. Closing the dialog lets it go.
  const pairing = connectOpen && !paired && (state === 'connecting' || state === 'connected')
  useEffect(() => (pairing ? holdRelay() : undefined), [pairing])

  // Pair again: drop the session that is not answering (its relay and stored keys), then open the dialog, which
  // starts a fresh pairing once the hook is idle. A dead relay could hold the goodbye forever, so past
  // REPAIR_TIMEOUT_MS the stored session is cleared by hand and the page reloads into a clean pairing.
  const repair = useCallback(() => {
    const fallback = setTimeout(() => {
      try {
        localStorage.removeItem(SESSION_KEY)
      } catch {
        // Storage refused: the reload still drops the relay.
      }
      window.location.reload()
    }, REPAIR_TIMEOUT_MS)
    void wc
      .disconnect()
      .then(() => setConnectOpen(true))
      .finally(() => clearTimeout(fallback))
  }, [wc])

  // Every Connect button: a paired wallet that stopped answering is paired again; otherwise the dialog opens.
  const openConnect = useCallback(() => {
    if (paired && !answering) repair()
    else setConnectOpen(true)
  }, [paired, answering, repair])

  // A wallet that ends the session itself (its remove button sends a goodbye) is said, not just shown. So is a
  // wallet that was asked to approve Hashi and said no (Selene ends the pairing then).
  const wasPaired = useRef(false)
  const wasApproving = useRef<string | null>(null)
  useEffect(() => {
    if (approving) wasApproving.current = wc.walletName ?? 'Your wallet'
    if (paired) {
      wasPaired.current = true
      wasApproving.current = null
    } else if (state === 'disconnected' && wasPaired.current) {
      wasPaired.current = false
      toastManager.add({
        type: 'info',
        title: 'Your wallet ended the connection',
        description: 'Connect it again to keep swapping.',
      })
    } else if (state === 'disconnected' && wasApproving.current) {
      toastManager.add({
        type: 'info',
        title: `${wasApproving.current} did not connect`,
        description: 'Connect again, and approve Hashi in your wallet.',
      })
      wasApproving.current = null
    } else if (state === 'idle') {
      wasPaired.current = false
      wasApproving.current = null
    }
  }, [paired, approving, state, wc.walletName])

  // Kept only while paired, so a disconnect hides the last scan's addresses at once.
  const receive = paired ? scan.data?.addresses.find((a) => a.path === 'receive') : undefined

  const value = useMemo(
    () => ({ wc, paired, approving, checking, restoring, answering, repair, scan, receive, openConnect }),
    [wc, paired, approving, checking, restoring, answering, repair, scan, receive, openConnect],
  )
  return (
    <BchWalletContext.Provider value={value}>
      {children}
      <BchConnectDialog
        wc={wc}
        paired={paired}
        approving={approving}
        unreadableKeys={unreadableKeys}
        open={connectOpen}
        onOpenChange={setConnectOpen}
      />
    </BchWalletContext.Provider>
  )
}

export function useBchWallet(): BchWallet {
  const value = useContext(BchWalletContext)
  if (!value) throw new Error('useBchWallet must be used inside BchWalletProvider')
  return value
}
