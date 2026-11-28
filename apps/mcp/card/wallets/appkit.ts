// Stands in for hashi.cash's lib/evm/appkit.ts when the card bundles lib/evm/actions.ts (build.mjs swaps the import).
// The site's wallet actions ask `wagmiAdapter.wagmiConfig`; in the card that config is the WalletConnect one built in
// ./evm.ts, since AppKit's modal can't open inside a chat app's sandbox.

import type { Config } from '@wagmi/core'
import { wagmiConfig } from './evm'

export const wagmiAdapter: { readonly wagmiConfig: Config } = {
  get wagmiConfig() {
    return wagmiConfig()
  },
}
