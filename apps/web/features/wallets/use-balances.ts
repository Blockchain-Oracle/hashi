'use client'

import { useQuery } from '@tanstack/react-query'
import { type Config, getBalance, readContracts } from '@wagmi/core'
import { useMemo } from 'react'
import { type Address, erc20Abi } from 'viem'
import { totals } from '@/lib/bch/funding'
import { BCH_ASSETS, type BchAssetId, OUTSIDE_COINS, type OutsideCoin } from '@/lib/constants/assets'
import { CHAINS, type ChainId, EXTERNAL_CHAIN_IDS } from '@/lib/constants/chains'
import { BALANCE_REFETCH_MS } from '@/lib/constants/limits'
import { wagmiAdapter } from '@/lib/evm/appkit'
import { getLamports, getSplBalance } from '@/lib/solana/rpc'
import { useBchWallet } from './bch-wallet'
import { useEvmWallet } from './evm-wallet'

/** `USDC.base`, `ETH.ethereum`, … for a coin elsewhere; `PUSD`, `MUSD`, `BCH` on Bitcoin Cash. */
export type AssetKey = string

export function coinKey(coin: Pick<OutsideCoin, 'symbol' | 'chain'>): AssetKey {
  return `${coin.symbol}.${coin.chain}`
}

export interface Balances {
  /** What each connected wallet holds, in base units. Missing = not connected or not read yet. */
  assets: ReadonlyMap<AssetKey, bigint>
  /** The fee coin on each chain (wei, lamports, or spendable sats on Bitcoin Cash). */
  native: ReadonlyMap<ChainId, bigint>
  /** A connected wallet is still being read for the first time. */
  reading: boolean
}

/** Tokens are read from their contracts; a network's own coin is the wallet's balance itself. */
const tokens = OUTSIDE_COINS.flatMap((c) => (c.address === null ? [] : [{ coin: c, address: c.address }]))
const EVM_TOKENS = tokens.filter(({ coin }) => CHAINS[coin.chain].kind === 'evm')
const SOLANA_TOKENS = tokens.filter(({ coin }) => coin.chain === 'solana')
const OWN_COINS = OUTSIDE_COINS.filter((c) => c.address === null)
const EVM_CHAIN_IDS = EXTERNAL_CHAIN_IDS.filter((id) => CHAINS[id].kind === 'evm')

function evmChainId(chain: ChainId): number {
  return (CHAINS[chain] as { evmChainId: number }).evmChainId
}

/**
 * Balances from all three sides at once: every token and the network's own coin on eight EVM chains (one batched read
 * per chain) and on Solana, and BCH, PUSD and MUSD from the Bitcoin Cash wallet's own coin scan.
 */
export function useBalances(): Balances {
  const { evmAddress, solanaAddress } = useEvmWallet()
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
        if (token && r.status === 'success') assets.set(coinKey(token.coin), r.result as bigint)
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
    queryKey: ['balances', 'solana', solanaAddress],
    enabled: Boolean(solanaAddress),
    refetchInterval: BALANCE_REFETCH_MS,
    queryFn: async ({ signal }) => {
      const owner = solanaAddress as string
      const [tokens, lamports] = await Promise.all([
        Promise.allSettled(SOLANA_TOKENS.map(({ address }) => getSplBalance(owner, address, signal))),
        getLamports(owner, signal),
      ])
      const assets = new Map<AssetKey, bigint>()
      tokens.forEach((r, i) => {
        const token = SOLANA_TOKENS[i]
        if (token && r.status === 'fulfilled') assets.set(coinKey(token.coin), r.value)
      })
      return { assets, native: new Map<ChainId, bigint>([['solana', lamports]]) }
    },
  })

  const reading = evm.isLoading || solana.isLoading || scan.isLoading
  return useMemo(() => {
    const assets = new Map<AssetKey, bigint>([...(evm.data?.assets ?? []), ...(solana.data?.assets ?? [])])
    const native = new Map<ChainId, bigint>([...(evm.data?.native ?? []), ...(solana.data?.native ?? [])])
    for (const coin of OWN_COINS) {
      const held = native.get(coin.chain)
      if (held !== undefined) assets.set(coinKey(coin), held)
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
  }, [evm.data, solana.data, scan.data, reading])
}
