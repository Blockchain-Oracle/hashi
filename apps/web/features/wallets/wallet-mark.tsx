import { ChainLogo } from '@/components/kit/logos'
import type { ChainId } from '@/lib/constants/chains'
import { cn } from '@/lib/utils'
import type { WalletIdentity } from './identity'

/**
 * A connected wallet's own icon, or its network's mark when the wallet gives none. `badge` adds the network to the icon,
 * where one wallet can stand twice: MetaMask for Ethereum and for Tron.
 */
export function WalletMark({
  identity,
  chain,
  size,
  badge = false,
}: {
  identity: WalletIdentity | undefined
  chain: ChainId
  size: number
  badge?: boolean
}) {
  if (!identity?.icon) return <ChainLogo chain={chain} size={size} />
  const icon = (
    // biome-ignore lint/performance/noImgElement: the wallet's own icon, from an address it chooses
    <img
      src={identity.icon}
      alt=""
      width={size}
      height={size}
      className="shrink-0"
      style={{ borderRadius: size * 0.28 }}
    />
  )
  if (!badge) return icon
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      {icon}
      <span
        className={cn(
          'absolute -right-1 -bottom-1 bg-muted ring-2 ring-muted',
          chain === 'base' ? 'rounded-[3px]' : 'rounded-full',
        )}
      >
        <ChainLogo chain={chain} size={Math.round(size * 0.42)} />
      </span>
    </span>
  )
}
