import {
  deriveHdPath,
  deriveHdPathRelative,
  deriveHdPrivateNodeFromSeed,
  type HdPrivateNodeValid,
  secp256k1,
} from '@bitauth/libauth'
import type { DappConnectionManager } from '@wizardconnect/dapp'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Finding a wallet's coins, with a stand-in for the chain: which addresses were used, and what they hold. */

const chain = vi.hoisted(() => ({
  used: new Set<string>(),
  coins: new Map<string, bigint>(),
  asked: [] as string[],
}))

vi.mock('./electrum', () => ({
  historyLength: async (address: string) => {
    chain.asked.push(address)
    return chain.used.has(address) ? 1 : 0
  },
  listUnspent: async (address: string) => {
    const value = chain.coins.get(address)
    return value === undefined ? [] : [{ txid: address, vout: 0, value, height: 1 }]
  },
}))

const root = deriveHdPath(deriveHdPrivateNodeFromSeed(new Uint8Array(32).fill(7)), "m/44'/145'/0'")

/** A paired wallet that shares its receive (0) and change (1) keys, as every WizardConnect wallet does. */
const manager = {
  getPubkey: (child: number, index: bigint) =>
    secp256k1.derivePublicKeyCompressed(
      (deriveHdPathRelative(root as HdPrivateNodeValid, `${child}/${index}`) as HdPrivateNodeValid)
        .privateKey,
    ),
} as unknown as DappConnectionManager

type Path = 'receive' | 'change'

/** A fresh copy of the module: what earlier scans learned is module state. */
async function fresh() {
  vi.resetModules()
  const { deriveAddress, scanWallet } = await import('./wallet')
  const at = (path: Path, index: number) => deriveAddress(manager, path, index)?.plain as string
  return {
    scan: () => scanWallet(manager),
    use: (path: Path, index: number, sats?: bigint) => {
      chain.used.add(at(path, index))
      if (sats === undefined) chain.coins.delete(at(path, index))
      else chain.coins.set(at(path, index), sats)
    },
  }
}

const total = (utxos: { value: bigint }[]) => utxos.reduce((sum, u) => sum + u.value, 0n)

beforeEach(() => {
  chain.used.clear()
  chain.coins.clear()
  chain.asked.length = 0
})

describe('scanWallet', () => {
  // Where each wallet's own code can put coins (read from their source, 2026-12-28): how many addresses it has used on
  // each path, and the furthest place its next coin can land.
  it.each([
    // 20 unused in a row on either path, each counted on its own (GAP_SIZE, ADDRESS_GAP_LIMIT).
    { name: 'Cashonize', receive: 31, change: 6, coins: { receive: 50, change: 25 } },
    { name: 'Selene', receive: 31, change: 6, coins: { receive: 50, change: 25 } },
    // 20 on receive, 6 on change.
    { name: 'Electron Cash', receive: 31, change: 6, coins: { receive: 50, change: 11 } },
    // One counter for both paths: 60 payments in, then the first one out leaves its change at 60.
    { name: 'Paytaca', receive: 60, change: 0, coins: { receive: 61, change: 60 } },
    { name: 'a new wallet', receive: 0, change: 0, coins: { receive: 0, change: 0 } },
  ])('finds every coin where $name puts them, on the first look and on later ones', async (layout) => {
    const wallet = await fresh()
    for (let i = 0; i < layout.receive; i++) wallet.use('receive', i)
    for (let i = 0; i < layout.change; i++) wallet.use('change', i)
    wallet.use('receive', layout.coins.receive, 21_156n)
    wallet.use('change', layout.coins.change, 2_636_515n)
    expect(total((await wallet.scan()).utxos)).toBe(2_657_671n)
    expect(total((await wallet.scan()).utxos)).toBe(2_657_671n)
  })

  it('finds a coin after a long run of addresses that were never paid', async () => {
    const wallet = await fresh()
    wallet.use('receive', 0)
    wallet.use('receive', 150, 2_636_515n)
    expect(total((await wallet.scan()).utxos)).toBe(2_636_515n)
  })

  it('looks deep once: later scans read few addresses and still find what the wallet does next', async () => {
    const wallet = await fresh()
    wallet.use('receive', 150, 1_000n)
    await wallet.scan()
    const first = chain.asked.length
    chain.asked.length = 0
    wallet.use('receive', 150)
    wallet.use('change', 151, 900n)
    expect(total((await wallet.scan()).utxos)).toBe(900n)
    expect(chain.asked.length).toBeLessThan(first / 1.5)
  })

  it('keeps each path in order: its used addresses, then its next fresh one', async () => {
    const wallet = await fresh()
    wallet.use('receive', 0)
    wallet.use('receive', 3)
    wallet.use('change', 5)
    const { addresses } = await wallet.scan()
    expect(addresses.map((a) => `${a.path} ${a.index}`)).toEqual([
      'receive 0',
      'receive 3',
      'receive 4',
      'change 5',
      'change 6',
    ])
  })
})
