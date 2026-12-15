// The paying wallet on an EVM chain. What the wallet is asked to do is hashi.cash's own lib/evm/actions.ts, imported
// as is (the transfer, THORChain's approve and deposit, the USDC gasless signature). Only the connection is the
// card's: WalletConnect with its code drawn as Hashi's QR, because AppKit's modal can't open in a chat's sandbox.
// Chain reads go through Reown's RPC, as on hashi.cash (WagmiAdapter's default). Loaded only when a wallet is needed.

import { walletConnect } from '@wagmi/connectors'
import {
  type Config,
  connect,
  createConfig,
  getAccount,
  getBalance,
  getTransactionCount,
  http,
  readContract,
  readContracts,
  reconnect,
  type Transport,
  watchAccount,
} from '@wagmi/core'
import { type Address, erc20Abi } from 'viem'
import { arbitrum, avalanche, base, bsc, mainnet, optimism, polygon } from 'viem/chains'
import { OUTSIDE_COINS } from '../../../web/lib/constants/assets'
import { REOWN_PROJECT_ID, RESTORE_TIMEOUT_MS, SERVER } from '../config'
import { errText, report } from '../host'
import { flow } from '../state'
import { render } from '../views'

export {
  approveIfNeeded,
  ensureChain,
  signUsdcTransferAuthorization,
  thorDeposit,
  transferErc20,
} from '../../../web/lib/evm/actions'

const CHAINS = { base, ethereum: mainnet, arbitrum, optimism, polygon, avalanche, bsc } as const
const reownRpc = (chainId: number) =>
  `https://rpc.walletconnect.org/v1/?chainId=eip155:${chainId}&projectId=${REOWN_PROJECT_ID}`

let config: Config | undefined
/** Runs once after a fresh connection (the tracker pays the swap that was waiting for the wallet). */
let afterConnect: (() => void) | undefined

/** The card's wagmi config: every chain Hashi takes stablecoins from, one WalletConnect connector. */
export function wagmiConfig(): Config {
  if (config) return config
  const chains = Object.values(CHAINS)
  config = createConfig({
    chains: chains as unknown as readonly [typeof base, ...(typeof base)[]],
    connectors: [
      walletConnect({
        projectId: REOWN_PROJECT_ID,
        showQrModal: false,
        metadata: {
          name: 'Hashi',
          description: 'Stablecoins from any chain to Bitcoin Cash',
          url: 'https://hashi.cash',
          icons: [`${SERVER}/icon.png`],
        },
      }),
    ],
    transports: Object.fromEntries(chains.map((c) => [c.id, http(reownRpc(c.id))])) as Record<
      typeof base.id,
      Transport
    >,
  })
  config.connectors[0]?.emitter.on('message', ({ type, data }) => {
    if (type !== 'display_uri') return
    flow.evmQr = data as string
    report('WalletConnect code shown', true)
    render()
  })
  watchAccount(config, { onChange: onAccount })
  return config
}

function onAccount(account: ReturnType<typeof getAccount>) {
  if (account.status === 'disconnected' && flow.evm) {
    flow.evm = null
    return render()
  }
  if (account.status !== 'connected' || !account.address) return
  const fresh = flow.evm?.address !== account.address
  flow.evm = {
    name: account.connector?.name ?? 'Wallet',
    address: account.address,
    chainId: account.chainId ?? base.id,
  }
  flow.evmPairing = false
  flow.evmQr = null
  if (!fresh) return
  report('paying wallet connected', true, { wallet: account.connector?.name, chainId: account.chainId })
  render()
  void import('../balances').then((b) => b.refreshBalances())
  const next = afterConnect
  afterConnect = undefined
  next?.()
}

/**
 * What a sent deposit changes, read before and after an ask whose answer never came: the wallet's transaction count
 * (pending ones included, so one still waiting for a block counts) and its balance of the token (which also moves
 * for a smart-contract wallet, whose own count doesn't).
 */
export async function walletSnapshot(chainId: number, token: Address, owner: Address) {
  const cfg = wagmiConfig()
  const [nonce, balance] = await Promise.all([
    getTransactionCount(cfg, { chainId, address: owner, blockTag: 'pending' }),
    readContract(cfg, { chainId, address: token, abi: erc20Abi, functionName: 'balanceOf', args: [owner] }),
  ])
  return { nonce, balance }
}

/**
 * Where Pay no gas runs (Hashi's relayer, lib/relay/policy.ts): the wallet's coin there is read as `gas.<chain>`, so a
 * wallet that can't pay its own gas gets the switch on and locked, as on hashi.cash.
 */
const GAS_CHAINS = ['base'] as const

/** The stablecoins the card's chains carry (Solana's are sent yourself, so never read here). */
const EVM_COINS = OUTSIDE_COINS.filter((s) => s.chain in CHAINS)

/**
 * Every USDC and USDT the wallet holds on the seven EVM chains, by asset key (use-balances.ts reads the same, one
 * batched read per chain). A chain that doesn't answer is left out, never read as zero.
 */
export async function tokenBalances(owner: Address): Promise<Record<string, string>> {
  const cfg = wagmiConfig()
  const [results, gas] = await Promise.all([
    readContracts(cfg, {
      allowFailure: true,
      contracts: EVM_COINS.map((s) => ({
        chainId: CHAINS[s.chain as keyof typeof CHAINS].id,
        address: s.address as Address,
        abi: erc20Abi,
        functionName: 'balanceOf' as const,
        args: [owner] as const,
      })),
    }),
    Promise.all(
      GAS_CHAINS.map((chain) =>
        getBalance(cfg, { chainId: CHAINS[chain].id, address: owner }).then(
          (b) => b.value,
          () => undefined,
        ),
      ),
    ),
  ])
  const values: Record<string, string> = {}
  GAS_CHAINS.forEach((chain, i) => {
    const held = gas[i]
    if (held !== undefined) values[`gas.${chain}`] = held.toString()
  })
  results.forEach((r, i) => {
    const s = EVM_COINS[i]
    if (s && r.status === 'success') values[`${s.symbol}.${s.chain}`] = (r.result as bigint).toString()
  })
  return values
}

/** The person said no in their wallet: nothing was sent. */
export const isRefusal = (e: unknown) => walletError(e).startsWith('You declined')

/** The wallet's words for "no", and a short reason for anything else. */
export function walletError(e: unknown) {
  const err = e as {
    name?: string
    code?: number
    shortMessage?: string
    message?: string
    cause?: { code?: number }
  }
  const text = `${err.name ?? ''} ${err.shortMessage ?? ''} ${err.message ?? ''}`
  if (err.code === 4001 || err.cause?.code === 4001 || /UserRejected|rejected|denied|cancel/i.test(text))
    return 'You declined in your wallet. Nothing was sent.'
  return (
    (err.shortMessage ?? err.message ?? 'Your wallet could not send it.').split('\n')[0]?.slice(0, 180) ?? ''
  )
}

/** A WalletConnect session this browser already has comes back without a new code. */
let restoreTried = false
export async function restoreWallet() {
  if (restoreTried || !REOWN_PROJECT_ID) return
  restoreTried = true
  try {
    await Promise.race([reconnect(wagmiConfig()), new Promise((r) => setTimeout(r, RESTORE_TIMEOUT_MS))])
  } catch {}
}

/** A new pairing code for the wallet that pays on `chain`; `then` runs once it's connected. */
export async function pairWallet(chain: string, then?: () => void) {
  flow.evmPairing = true
  flow.evmQr = null
  flow.error = ''
  render()
  const chainId = CHAINS[chain as keyof typeof CHAINS]?.id
  if (!REOWN_PROJECT_ID || !chainId) {
    flow.evmPairing = false
    flow.error = REOWN_PROJECT_ID
      ? 'This chain is paid by sending it yourself.'
      : 'Wallet connections aren’t set up on this server.'
    return render()
  }
  try {
    const wallet = wagmiConfig()
    const connector = wallet.connectors[0]
    if (!connector) throw new Error('No WalletConnect connector')
    if (getAccount(wallet).status === 'connected') await connector.disconnect().catch(() => {})
    afterConnect = then
    await connect(wallet, { connector, chainId } as never)
  } catch (e) {
    afterConnect = undefined
    flow.evmPairing = false
    flow.evmQr = null
    flow.error = walletError(e).startsWith('You declined')
      ? 'You declined the connection in your wallet.'
      : 'Your wallet didn’t connect. Try again.'
    report('paying wallet connect', false, errText(e))
    render()
  }
}
