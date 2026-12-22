import type { Config } from '@wagmi/core'
import { wagmiAdapter } from './appkit'

/** A name that could be an ENS one: letters, a dot, letters, no spaces ("name.eth", "name.base.eth"). */
export function looksLikeName(text: string): boolean {
  return /^[^\s./:]+(\.[^\s./:]+)*\.[a-z]{2,}$/i.test(text.trim())
}

/**
 * The address an ENS name points to, or null. Loaded only when a name is typed: normalising one (so look-alike letters
 * never resolve to someone else) carries Unicode's tables with it.
 */
export async function resolveName(name: string): Promise<string | null> {
  const [{ getEnsAddress }, { normalize }] = await Promise.all([import('@wagmi/core'), import('viem/ens')])
  return getEnsAddress(wagmiAdapter?.wagmiConfig as Config, { name: normalize(name.trim()), chainId: 1 })
}
