import { getAddress, isAddress } from 'viem'
import { bitcoinAddress, solanaAddress, tonAddress, tronAddress } from '@/lib/address'
import { normalizeBchAddress, parseBchAddress } from '@/lib/bch/address'
import { OUTSIDE_COINS } from '@/lib/constants/assets'
import type { ChainKind } from '@/lib/constants/chains'

/**
 * Guards for a custom recipient. The costly mistakes are sending to a token's own contract, to an
 * address on the wrong chain, or to a typo; each is caught here before any quote asks for a deposit address.
 */

export type RecipientCheck = { ok: true; address: string } | { ok: false; error: string }

/** A contract or mint in the one form its network's addresses are compared in. */
function contractKey(address: string) {
  return (tonAddress(address) ?? address).toLowerCase()
}
const TOKEN_CONTRACTS = new Set(OUTSIDE_COINS.flatMap((c) => (c.address ? [contractKey(c.address)] : [])))

const NETWORK: Record<ChainKind, { name: string; shape: string }> = {
  bch: { name: 'Bitcoin Cash', shape: 'bitcoincash:q…' },
  evm: { name: 'EVM', shape: '0x…' },
  solana: { name: 'Solana', shape: '32 to 44 letters and numbers' },
  tron: { name: 'Tron', shape: 'T…' },
  ton: { name: 'TON', shape: 'UQ… or EQ…' },
  bitcoin: { name: 'Bitcoin', shape: 'bc1…, 1… or 3…' },
}

function article(name: string) {
  return /^[AEIOU]/.test(name) ? 'an' : 'a'
}

/** The network an address belongs to, when its form says so. (A `1…` or `3…` address is Bitcoin's and Bitcoin Cash's.) */
export function networkOf(text: string): ChainKind | undefined {
  if (isAddress(text, { strict: false })) return 'evm'
  if (typeof parseBchAddress(text) !== 'string') return 'bch'
  if (tronAddress(text)) return 'tron'
  if (tonAddress(text)) return 'ton'
  if (bitcoinAddress(text)) return 'bitcoin'
  if (solanaAddress(text)) return 'solana'
  return undefined
}

/** Says which network the address is really for, or what one for this side looks like. */
function refuse(kind: ChainKind, text: string): RecipientCheck {
  const wanted = NETWORK[kind]
  const found = networkOf(text)
  const need = `${article(wanted.name)} ${wanted.name} address (${wanted.shape})`
  return {
    ok: false,
    error:
      found && found !== kind
        ? `That is ${article(NETWORK[found].name)} ${NETWORK[found].name} address. This side needs ${need}.`
        : `Not a valid ${wanted.name} address (${wanted.shape}).`,
  }
}

const READ: Record<Exclude<ChainKind, 'bch' | 'evm'>, (text: string) => string | undefined> = {
  solana: solanaAddress,
  tron: tronAddress,
  ton: tonAddress,
  bitcoin: bitcoinAddress,
}

export function checkRecipient(kind: ChainKind, input: string): RecipientCheck {
  const text = input.trim()
  if (!text) return { ok: false, error: 'Paste an address.' }

  if (kind === 'bch') {
    if (isAddress(text, { strict: false })) return refuse(kind, text)
    try {
      // NEAR Intents and THORChain pay plain BCH to the `q…` form; a `z…` address is the same key.
      return { ok: true, address: normalizeBchAddress(text) }
    } catch (error) {
      if (networkOf(text)) return refuse(kind, text)
      const parsed = parseBchAddress(text)
      return { ok: false, error: typeof parsed === 'string' ? parsed : (error as Error).message }
    }
  }

  const address = kind === 'evm' ? (isAddress(text, { strict: false }) ? text : undefined) : READ[kind](text)
  if (!address) return refuse(kind, text)
  if (TOKEN_CONTRACTS.has(contractKey(address)))
    return { ok: false, error: 'That is a token contract. Funds sent there are lost.' }
  if (/^0x0{40}$/i.test(address)) return { ok: false, error: 'That is the zero address.' }
  return { ok: true, address: kind === 'evm' ? getAddress(address.toLowerCase()) : address }
}
