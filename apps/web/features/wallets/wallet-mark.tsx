import { ChainLogo } from '@/components/kit/logos'
import type { ChainId } from '@/lib/constants/chains'
import type { WalletIdentity } from './evm-wallet'

/** A connected wallet's own icon, or its network's mark when the wallet gives none. */
export function WalletMark({
  identity,
  chain,
  size,
}: {
  identity: WalletIdentity | undefined
  chain: ChainId
  size: number
}) {
  return identity?.icon ? (
    // biome-ignore lint/performance/noImgElement: the wallet's own icon, from an address it chooses
    <img
      src={identity.icon}
      alt=""
      width={size}
      height={size}
      className="shrink-0"
      style={{ borderRadius: size * 0.28 }}
    />
  ) : (
    <ChainLogo chain={chain} size={size} />
  )
}
