'use client'

import { useQuery } from '@tanstack/react-query'
import { type Config, getGasPrice } from '@wagmi/core'
import { useMemo } from 'react'
import { z } from 'zod'
import { BCH_ASSETS, type OutsideCoin } from '@/lib/constants/assets'
import { CHAINS } from '@/lib/constants/chains'
import {
  NATIVE_FEE_HEADROOM,
  SOLANA_PRIORITY_LAMPORTS,
  SOLANA_SIGNATURE_LAMPORTS,
  SOLANA_WALLET_BYTES,
  SPL_TOKEN_ACCOUNT_BYTES,
} from '@/lib/constants/fees'
import { GAS_PRICE_STALE_MS, PRICE_STALE_MS } from '@/lib/constants/limits'
import { CAULDRON_INDEXER_URL } from '@/lib/constants/providers'
import { depositGas, type UsdPrices } from '@/lib/engine/costs'
import type { ProviderId } from '@/lib/engine/types'
import { wagmiAdapter } from '@/lib/evm/appkit'
import { fetchJson } from '@/lib/http'
import { getNearTokens } from '@/lib/providers/near'
import { getRentExemption } from '@/lib/solana/rpc'

/**
 * Live coin prices, by symbol, from NEAR Intents' token list (the list Hashi already reads for routes). One price
 * per symbol: NEAR prices a coin the same on every chain.
 */
export function usePrices(): UsdPrices | undefined {
  const tokens = useQuery({
    queryKey: ['near', 'tokens'],
    queryFn: ({ signal }) => getNearTokens(signal),
    staleTime: PRICE_STALE_MS,
    refetchInterval: PRICE_STALE_MS,
  })
  return useMemo(() => {
    if (!tokens.data) return undefined
    const prices: Record<string, number> = {}
    for (const t of tokens.data) prices[t.symbol] ??= t.price
    return prices
  }, [tokens.data])
}

const cauldronPrice = z.object({ price: z.number() })

/**
 * The same prices with PUSD and MUSD added, for what a wallet is worth: sats per token on Cauldron (Riften's indexer)
 * times BCH's price. A swap never uses these; its quote carries its own.
 */
export function useHeldPrices(): UsdPrices | undefined {
  const prices = usePrices()
  const tokens = useQuery({
    queryKey: ['cauldron', 'prices'],
    staleTime: PRICE_STALE_MS,
    refetchInterval: PRICE_STALE_MS,
    queryFn: ({ signal }) =>
      Promise.all(
        (['PUSD', 'MUSD'] as const).map(async (id) => {
          const { category, decimals } = BCH_ASSETS[id]
          const url = `${CAULDRON_INDEXER_URL}/cauldron/price/${category}/current`
          const { price } = await fetchJson('Cauldron indexer', url, cauldronPrice, { signal })
          return [id, (price * 10 ** decimals) / SATS_PER_BCH] as const
        }),
      ),
  })
  return useMemo(() => {
    const bch = prices?.BCH
    if (!bch || !tokens.data) return prices
    return { ...prices, ...Object.fromEntries(tokens.data.map(([id, inBch]) => [id, inBch * bch])) }
  }, [prices, tokens.data])
}

export interface DepositFee {
  /** In the paying chain's fee coin, in its smallest unit (wei, lamports). */
  native: bigint
  /** What Max leaves in the wallet when the fee coin is itself what is paid. */
  keep: bigint
  nativeSymbol: string
  nativeDecimals: number
  usd: number | undefined
}

const SATS_PER_BCH = 1e8
const SOL_DECIMALS = 9
const EVM_DECIMALS = 18

/**
 * What the person pays in network fees to start each route from `coin`'s chain: measured gas × the chain's live gas
 * price on EVM chains; on Solana the signature fee, plus the deposit address's token-account rent for a token. Nothing
 * where no wallet connects: the fee there is between the person and wherever they send from.
 */
export function useDepositFees(
  coin: OutsideCoin | undefined,
  prices: UsdPrices | undefined,
): Partial<Record<ProviderId, DepositFee>> {
  const chain = coin ? CHAINS[coin.chain] : undefined
  const evmChainId = chain && 'evmChainId' in chain ? chain.evmChainId : undefined

  const gasPrice = useQuery({
    queryKey: ['gas-price', evmChainId],
    queryFn: () => getGasPrice(wagmiAdapter?.wagmiConfig as Config, { chainId: evmChainId as number }),
    enabled: Boolean(evmChainId && wagmiAdapter),
    staleTime: GAS_PRICE_STALE_MS,
    refetchInterval: GAS_PRICE_STALE_MS,
  })
  // A token opens an account at the deposit address; SOL itself only has to leave the wallet its own minimum.
  const solanaBytes = coin?.address === null ? SOLANA_WALLET_BYTES : SPL_TOKEN_ACCOUNT_BYTES
  const rent = useQuery({
    queryKey: ['solana', 'rent', solanaBytes],
    queryFn: ({ signal }) => getRentExemption(solanaBytes, signal),
    enabled: coin?.chain === 'solana',
    staleTime: Number.POSITIVE_INFINITY,
  })

  return useMemo(() => {
    if (!coin || !chain) return {}
    const nativeUsd = prices?.[chain.nativeSymbol]
    const fees: Partial<Record<ProviderId, DepositFee>> = {}
    if (chain.kind === 'solana') {
      if (rent.data === undefined) return fees
      const native = SOLANA_SIGNATURE_LAMPORTS + (coin.address === null ? 0n : rent.data)
      fees.near = {
        native,
        keep: SOLANA_SIGNATURE_LAMPORTS + SOLANA_PRIORITY_LAMPORTS + rent.data,
        nativeSymbol: chain.nativeSymbol,
        nativeDecimals: SOL_DECIMALS,
        usd: nativeUsd === undefined ? undefined : (Number(native) / 10 ** SOL_DECIMALS) * nativeUsd,
      }
      return fees
    }
    if (chain.kind !== 'evm' || gasPrice.data === undefined) return fees
    for (const provider of ['near', 'thorchain'] as const) {
      const gas = depositGas(provider, coin)
      if (gas === undefined) continue
      const native = gas * gasPrice.data
      fees[provider] = {
        native,
        keep: native * NATIVE_FEE_HEADROOM,
        nativeSymbol: chain.nativeSymbol,
        nativeDecimals: EVM_DECIMALS,
        usd: nativeUsd === undefined ? undefined : (Number(native) / 10 ** EVM_DECIMALS) * nativeUsd,
      }
    }
    return fees
  }, [coin, chain, prices, gasPrice.data, rent.data])
}
