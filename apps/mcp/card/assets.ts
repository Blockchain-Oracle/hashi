// What the card says about coins, networks and addresses. The lists are hashi.cash's own (lib/coins, lib/constants),
// so a coin added to the site is in the chat too.

import { ALL_COINS } from '../../web/lib/coins'
import {
  CHAINS,
  type ChainId,
  type ChainInfo,
  type ChainKind,
  EXTERNAL_CHAIN_IDS,
} from '../../web/lib/constants/chains'

const COINS = new Map(ALL_COINS.map((coin) => [coin.key, coin]))

/** A coin by its key: `ETH.base`, `BCH`. */
export const coinOf = (key: string) => COINS.get(key)

/** token-picker.tsx NETWORKS: Bitcoin Cash first. */
export const NETWORKS: ChainId[] = ['bch', ...EXTERNAL_CHAIN_IDS]

const infoOf = (chain: string): ChainInfo | undefined => CHAINS[chain as ChainId]
export const chainName = (chain: string) => infoOf(chain)?.name ?? chain
export const chainKind = (chain: string): ChainKind => infoOf(chain)?.kind ?? 'evm'
/** The coin a network's fees are paid in, as an asset key: `ETH.base`. */
export const feeCoin = (chain: string) => `${infoOf(chain)?.nativeSymbol}.${chain}`

const BASE58 = '[1-9A-HJ-NP-Za-km-z]'
/**
 * An address of each kind: how it starts, shown in an empty field, and its shape, so one for another network is caught
 * as it's pasted. The server checks it properly, checksum included, before any quote asks for a deposit address.
 */
const ADDRESS: Record<ChainKind, { hint: string; shape: RegExp }> = {
  bch: {
    hint: 'bitcoincash:q…',
    shape: /^(bitcoincash:)?[qpzr][a-z0-9]{41,60}$|^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/i,
  },
  evm: { hint: '0x…', shape: /^0x[0-9a-f]{40}$/i },
  solana: { hint: 'Solana address', shape: new RegExp(`^${BASE58}{32,44}$`) },
  tron: { hint: 'T…', shape: new RegExp(`^T${BASE58}{33}$`) },
  ton: { hint: 'UQ…', shape: /^[UE]Q[\w-]{46}$|^-?\d:[0-9a-fA-F]{64}$/ },
  bitcoin: { hint: 'bc1…', shape: new RegExp(`^bc1[a-z0-9]{39,59}$|^[13]${BASE58}{25,34}$`, 'i') },
}
export const addressHint = (chain: string) => ADDRESS[chainKind(chain)].hint
export const looksLikeAddress = (chain: string, text: string) =>
  ADDRESS[chainKind(chain)].shape.test(text.trim())

/** The marks of bch-connect-dialog.tsx's wallets. */
export const BCH_WALLETS = ['selene.png', 'paytaca.png', 'cashonize.png', 'electron-cash.png']
