'use client'

import { queryOptions, useQuery } from '@tanstack/react-query'
import { type Config, getBalance, readContracts } from '@wagmi/core'
import { useMemo } from 'react'
import { type Address, erc20Abi } from 'viem'
import { totals } from '@/lib/bch/funding'
import { getBitcoinCoins } from '@/lib/bitcoin/api'
import { type AssetKey, coinId } from '@/lib/coins'
import { BCH_ASSETS, type BchAssetId, OUTSIDE_COINS, type OutsideCoin } from '@/lib/constants/assets'
import { CHAINS, type ChainId, EXTERNAL_CHAIN_IDS } from '@/lib/constants/chains'
import { BALANCE_REFETCH_MS } from '@/lib/constants/limits'
import { wagmiAdapter } from '@/lib/evm/appkit'
import { getLamports, getSplBalance } from '@/lib/solana/rpc'
import { getGram, getTokenAccount } from '@/lib/ton/api'
import { getTrc20, getTrx } from '@/lib/tron/node'
import { useBchWallet } from './bch-wallet'
import { useOutsideWallets } from './outside-wallets'

export interface Balances {
  /** What each connected wallet holds, in base units. Missing = not connected or not read yet. */
  assets: ReadonlyMap<AssetKey, bigint>
  /** The fee coin on each chain, in its smallest unit (spendable sats on Bitcoin Cash). */
  native: ReadonlyMap<ChainId, bigint>
  /** A connected wallet is still being read for the first time. */
  reading: boolean
}

/** Tokens are read from their contracts; a network's own coin is the wallet's balance itself. */
const tokens = OUTSIDE_COINS.flatMap((c) => (c.address === null ? [] : [{ coin: c, address: c.address }]))
const EVM_TOKENS = tokens.filter(({ coin }) => CHAINS[coin.chain].kind === 'evm')
const SOLANA_TOKENS = tokens.filter(({ coin }) => coin.chain === 'solana')
const TRON_TOKENS = tokens.filter(({ coin }) => coin.chain === 'tron')
const TON_TOKENS = tokens.filter(({ coin }) => coin.chain === 'ton')
const OWN_COINS = OUTSIDE_COINS.filter((c) => c.address === null)
const EVM_CHAIN_IDS = EXTERNAL_CHAIN_IDS.filter((id) => CHAINS[id].kind === 'evm')

function evmChainId(chain: ChainId): number {
  return (CHAINS[chain] as { evmChainId: number }).evmChainId
}

/** A Bitcoin wallet's coins: its balance here, and what sending them all costs (features/market/use-market.ts). */
export function bitcoinCoinsQuery(address: string | undefined) {
  return queryOptions({
    queryKey: ['bitcoin', 'coins', address],
    queryFn: ({ signal }) => getBitcoinCoins(address as string, signal),
    refetchInterval: BALANCE_REFETCH_MS,
  })
}

/** One network's own coin and its tokens. A token that did not answer is left out: unknown, never zero. */
async function readWallet(
  chain: ChainId,
  own: Promise<bigint>,
  held: { coin: OutsideCoin; read: Promise<bigint> }[],
) {
  const [amount, ...answers] = await Promise.all([
    own,
    ...held.map(({ read }) => read.catch(() => undefined)),
  ])
  const assets = new Map<AssetKey, bigint>()
  held.forEach(({ coin }, i) => {
    const value = answers[i]
    if (value !== undefined) assets.set(coinId(coin), value)
  })
  return { assets, native: new Map<ChainId, bigint>([[chain, amount]]) }
}

/**
 * Balances from every connected wallet at once: every token and the network's own coin on eight EVM chains (one batched
 * read per chain), on Solana, Tron, TON and Bitcoin, and BCH, PUSD and MUSD from the Bitcoin Cash wallet's own coin scan.
 */
export function useBalances(): Balances {
  const { addresses } = useOutsideWallets()
  const evmAddress = addresses.evm
  const { scan } = useBchWallet()

  const evm = useQuery({
    queryKey: ['balances', 'evm', evmAddress],
    enabled: Boolean(evmAddress && wagmiAdapter),
    refetchInterval: BALANCE_REFETCH_MS,
    queryFn: async () => {
      const config = wagmiAdapter?.wagmiConfig as Config
      const owner = evmAddress as Address
      const [tokens, natives] = await Promise.all([
        readContracts(config, {
          allowFailure: true,
          contracts: EVM_TOKENS.map(({ coin, address }) => ({
            chainId: evmChainId(coin.chain),
            address: address as Address,
            abi: erc20Abi,
            functionName: 'balanceOf' as const,
            args: [owner] as const,
          })),
        }),
        Promise.allSettled(
          EVM_CHAIN_IDS.map((chain) => getBalance(config, { address: owner, chainId: evmChainId(chain) })),
        ),
      ])
      const assets = new Map<AssetKey, bigint>()
      tokens.forEach((r, i) => {
        const token = EVM_TOKENS[i]
        if (token && r.status === 'success') assets.set(coinId(token.coin), r.result as bigint)
      })
      const native = new Map<ChainId, bigint>()
      natives.forEach((r, i) => {
        const chain = EVM_CHAIN_IDS[i]
        if (chain && r.status === 'fulfilled') native.set(chain, r.value.value)
      })
      return { assets, native }
    },
  })

  const solana = useQuery({
    queryKey: ['balances', 'solana', addresses.solana],
    enabled: Boolean(addresses.solana),
    refetchInterval: BALANCE_REFETCH_MS,
    queryFn: async ({ signal }) => {
      const owner = addresses.solana as string
      return readWallet(
        'solana',
        getLamports(owner, signal),
        SOLANA_TOKENS.map(({ coin, address }) => ({ coin, read: getSplBalance(owner, address, signal) })),
      )
    },
  })

  const tron = useQuery({
    queryKey: ['balances', 'tron', addresses.tron],
    enabled: Boolean(addresses.tron),
    refetchInterval: BALANCE_REFETCH_MS,
    queryFn: ({ signal }) => {
      const owner = addresses.tron as string
      return readWallet(
        'tron',
        getTrx(owner, signal),
        TRON_TOKENS.map(({ coin, address }) => ({ coin, read: getTrc20(owner, address, signal) })),
      )
    },
  })

  const ton = useQuery({
    queryKey: ['balances', 'ton', addresses.ton],
    enabled: Boolean(addresses.ton),
    refetchInterval: BALANCE_REFETCH_MS,
    queryFn: ({ signal }) => {
      const owner = addresses.ton as string
      return readWallet(
        'ton',
        getGram(owner, signal),
        TON_TOKENS.map(({ coin, address }) => ({
          coin,
          read: getTokenAccount(owner, address, signal).then((account) => account?.balance ?? 0n),
        })),
      )
    },
  })

  const bitcoin = useQuery({ ...bitcoinCoinsQuery(addresses.bitcoin), enabled: Boolean(addresses.bitcoin) })

  const reading = [evm, solana, tron, ton, bitcoin, scan].some((q) => q.isLoading)
  return useMemo(() => {
    const read = [evm.data, solana.data, tron.data, ton.data]
    const assets = new Map<AssetKey, bigint>(read.flatMap((wallet) => [...(wallet?.assets ?? [])]))
    const native = new Map<ChainId, bigint>(read.flatMap((wallet) => [...(wallet?.native ?? [])]))
    if (bitcoin.data) native.set('bitcoin', BigInt(bitcoin.data.reduce((sum, coin) => sum + coin.value, 0)))
    for (const coin of OWN_COINS) {
      const held = native.get(coin.chain)
      if (held !== undefined) assets.set(coinId(coin), held)
    }
    if (scan.data) {
      const sum = totals(scan.data.utxos)
      native.set('bch', sum.sats)
      assets.set('BCH', sum.sats)
      for (const id of ['PUSD', 'MUSD'] as const satisfies BchAssetId[]) {
        assets.set(id, sum.tokens.get(BCH_ASSETS[id].category) ?? 0n)
      }
    }
    return { assets, native, reading }
  }, [evm.data, solana.data, tron.data, ton.data, bitcoin.data, scan.data, reading])
}
