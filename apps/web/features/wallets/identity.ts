import type { WalletKind } from '@/lib/constants/chains'

/** Hashi's vermilion in each theme (the dark one is lifted for contrast on ink), for windows other libraries draw. */
export const ACCENT = { light: '#FF2F00', dark: '#FF4419' } as const

/** What a connected wallet calls itself, with its own icon. */
export interface WalletIdentity {
  name: string
  icon?: string
  /** Paired with a phone: Reown keeps one such pairing for every network, and ending it ends them all. */
  phone?: boolean
  /** The link that brings that phone's wallet app to the front. */
  app?: string
}

/** What each family's wallets are called: "Connect a Tron wallet". */
export const FAMILY: Record<WalletKind, string> = {
  evm: 'EVM',
  solana: 'Solana',
  tron: 'Tron',
  ton: 'TON',
  bitcoin: 'Bitcoin',
}

/** "an EVM wallet", "a Tron wallet". */
export function aWallet(kind: WalletKind): string {
  return `${kind === 'evm' ? 'an' : 'a'} ${FAMILY[kind]} wallet`
}
