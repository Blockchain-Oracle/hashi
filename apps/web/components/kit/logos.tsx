import { NetworkNearProtocol } from '@web3icons/react'
import Image from 'next/image'
import type { BchAssetId, OutsideSymbol } from '@/lib/constants/assets'
import type { ChainId } from '@/lib/constants/chains'
import { cn } from '@/lib/utils'

/**
 * Real marks only. Coin and network marks are web3icons' disc versions (MIT), rendered once to files under
 * `public/networks` and `public/tokens`. PUSD and MUSD use the icons their issuers publish in their token metadata
 * (BCMR): paryonusd.com/logo.svg and meta.moria.money/m1.png. USDG's is the issuer's own mark, and Base's is the blue
 * square it uses itself.
 *
 * Files, never inline SVG: web3icons defines its clips and gradients by fixed ids, so every copy on a page points at
 * the first one, and when that copy sits inside something hidden (`display: none`) Chrome paints the others blank.
 */
const ASSET_FILE: Record<OutsideSymbol | BchAssetId, string> = {
  USDC: 'usdc.svg',
  USDT: 'usdt.svg',
  USDG: 'usdg.png',
  ETH: 'eth.svg',
  BNB: 'bnb.svg',
  POL: 'pol.svg',
  AVAX: 'avax.svg',
  SOL: 'sol.svg',
  TRX: 'trx.svg',
  GRAM: 'gram.svg',
  BTC: 'btc.svg',
  PUSD: 'pusd.svg',
  MUSD: 'musd.png',
  BCH: 'bch.svg',
}

export function ChainLogo({
  chain,
  size = 24,
  className,
}: {
  chain: ChainId
  size?: number
  className?: string
}) {
  return (
    <Image
      src={`/networks/${chain}.svg`}
      alt=""
      width={size}
      height={size}
      className={cn('shrink-0', chain !== 'base' && 'rounded-full', className)}
    />
  )
}

export function AssetLogo({
  asset,
  size = 32,
  className,
}: {
  asset: OutsideSymbol | BchAssetId
  size?: number
  className?: string
}) {
  return (
    <Image
      src={`/tokens/${ASSET_FILE[asset]}`}
      alt=""
      width={size}
      height={size}
      className={cn('shrink-0 rounded-full', className)}
    />
  )
}

/** Coins that wear their network's own mark: a badge would only repeat it. */
const SAME_MARK: Partial<Record<ChainId, OutsideSymbol | BchAssetId>> = {
  bch: 'BCH',
  ethereum: 'ETH',
  bsc: 'BNB',
  polygon: 'POL',
  avalanche: 'AVAX',
  solana: 'SOL',
  tron: 'TRX',
  bitcoin: 'BTC',
}

/** The asset's logo with its chain's logo badged at the lower right. */
export function AssetOnChain({
  asset,
  chain,
  size = 32,
  className,
}: {
  asset: OutsideSymbol | BchAssetId
  chain: ChainId
  size?: number
  className?: string
}) {
  if (SAME_MARK[chain] === asset)
    return <AssetLogo asset={asset} size={size} {...(className ? { className } : {})} />
  const badge = Math.round(size * 0.44)
  return (
    <span className={cn('relative inline-flex shrink-0', className)} style={{ width: size, height: size }}>
      <AssetLogo asset={asset} size={size} />
      <span
        className={cn(
          'absolute -right-1 -bottom-1 bg-card ring-2 ring-card',
          chain === 'base' ? 'rounded-[3px]' : 'rounded-full',
        )}
        style={{ width: badge, height: badge }}
      >
        <ChainLogo chain={chain} size={badge} />
      </span>
    </span>
  )
}

/** The services Hashi routes through. Cauldron's mark is the icon its own app serves (app.cauldron.quest). */
export function BrandLogo({
  brand,
  size = 24,
  className,
}: {
  brand: 'near' | 'thorchain' | 'cauldron'
  size?: number
  className?: string
}) {
  if (brand === 'near') {
    return (
      <NetworkNearProtocol size={size} variant="branded" className={cn('shrink-0 rounded-full', className)} />
    )
  }
  return (
    <Image
      src={brand === 'cauldron' ? '/brands/cauldron.png' : '/logos/thorchain.svg'}
      alt=""
      width={size}
      height={size}
      className={cn('shrink-0 rounded-full', className)}
    />
  )
}
