// What the card reports or asks for a swap it started, each with the key it got at the start: the deposit the
// wallet sent, a gasless USDC authorisation for hashi.cash's relayer, and a cancel. Plus the check that a THORChain
// deposit really is this swap's.

import { decodeEventLog, type Hash, parseAbi, zeroAddress } from 'viem'
import { CHAINS } from '../../../web/lib/constants/chains'
import { quoteDeadline } from '../../../web/lib/engine/runner'
import { advance, isTerminal } from '../../../web/lib/engine/swap'
import { submitNearDeposit } from '../../../web/lib/providers/near'
import { chainClient } from '../rpc'
import { siteUrl } from '../site'
import { walletAsk } from './bch-wallet'
import { assertCardKey, type CardRecord, findCoin, logFor } from './record'
import { exclusive, loadSwap, saveSwap } from './store'

const EVM_HASH = /^0x[0-9a-fA-F]{64}$/
const SOLANA_SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{60,100}$/

async function owned(id: string, key: string): Promise<CardRecord> {
  const record = await loadSwap(id)
  if (!record) throw new Error('No such swap')
  assertCardKey(record, key)
  return record
}

/**
 * The person's wallet sent the deposit: note it, and tell NEAR at once (it then looks for it sooner). A second report
 * changes nothing. A cancelled swap that gets its deposit anyway runs on: the cancel is lifted.
 */
export async function depositSent(id: string, key: string, txHash: string): Promise<CardRecord> {
  if (!EVM_HASH.test(txHash) && !SOLANA_SIGNATURE.test(txHash)) throw new Error('Not a transaction hash')
  return exclusive(id, async () => {
    const record = await owned(id, key)
    if (record.depositTx || isTerminal(record) || record.status !== 'quoted') return record
    if (record.provider === 'near' && record.depositAddress)
      void submitNearDeposit(txHash, record.depositAddress).catch(() => {})
    const { cancelledAt: _, ...live } = record
    const sent: CardRecord = advance(
      live,
      'deposit-sent',
      `Deposit sent to ${record.provider === 'near' ? 'NEAR Intents' : 'THORChain'}`,
      { depositTx: txHash, approvals: record.approvals + 1 },
    )
    await saveSwap(sent)
    return sent
  })
}

/** The time a swap's price stays good for paying into it, or nothing when it has no limit. */
const pastDeadline = (record: CardRecord) => {
  const deadline = quoteDeadline(record)
  return deadline !== undefined && Date.now() >= deadline
}

/** Gasless: the person signed an EIP-3009 authorisation in the card; hashi.cash's relayer submits it and pays the gas. */
export async function relayDeposit(
  id: string,
  key: string,
  auth: {
    from: string
    validAfter: string
    validBefore: string
    nonce: string
    v: number
    r: string
    s: string
  },
): Promise<CardRecord> {
  const record = await owned(id, key)
  if (!record.gasless || !record.depositAddress || !record.stable) throw new Error('Not a gasless swap')
  if (record.depositTx) return record
  if (record.status !== 'quoted' || record.cancelledAt) throw new Error('This swap no longer takes a deposit')
  if (pastDeadline(record)) throw new Error('This price ran out. Start a new swap.')
  const coin = findCoin(`${record.stable.symbol}.${record.stable.chain}`)
  const chain = CHAINS[coin.chain]
  const response = await fetch(siteUrl('/api/relay'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      ...auth,
      chainId: 'evmChainId' in chain ? chain.evmChainId : undefined,
      to: record.depositAddress,
      value: record.amountIn,
    }),
  })
  const body = (await response.json().catch(() => ({}))) as { hash?: string; error?: string }
  if (!response.ok || !body.hash) throw new Error(body.error ?? 'The relayer refused the deposit')
  return depositSent(id, key, body.hash)
}

const CANCELLED = 'Cancelled before any deposit: nothing was sent'

/**
 * The person cancels a swap they haven't paid. It stays watched until its quote runs out: a deposit already on its
 * way (sent from an exchange, or a wallet that answered late) still runs the swap to its end instead of being lost.
 */
export async function cancelSwap(id: string, key: string): Promise<CardRecord> {
  // Answered at once, not after the wallet's prompt (which holds the swap's lock): decline in the wallet instead.
  if (walletAsk(id)?.state === 'asking')
    throw new Error('Your wallet is being asked right now: decline there instead.')
  return exclusive(id, async () => {
    const record = await owned(id, key)
    if (isTerminal(record) || record.cancelledAt) return record
    if (record.status !== 'quoted' || record.depositTx || record.bchTxid)
      throw new Error(
        'This swap is already paid, so it runs to the end; Hashi refunds it if it can’t complete.',
      )
    if (record.broadcasting)
      throw new Error('A payment from your wallet may be on its way, so this swap runs on.')
    if (record.cauldronTxid)
      throw new Error(`Your ${record.bchAsset} was already sold for BCH, which is in your wallet now.`)
    if (walletAsk(id)?.state === 'asking')
      throw new Error('Your wallet is being asked right now: decline there instead.')
    const cancelled: CardRecord = { ...advance(record, 'quoted', CANCELLED), cancelledAt: Date.now() }
    await saveSwap(cancelled)
    logFor(id)('cancel', CANCELLED)
    return cancelled
  })
}

/** THORChain's router (docs: "event Deposit(address indexed to, address indexed asset, uint256 amount, string memo)"). */
const ROUTER_EVENTS = parseAbi([
  'event Deposit(address indexed to, address indexed asset, uint256 amount, string memo)',
])

/**
 * THORChain tracks a deposit by its transaction, so the transaction must be this swap's: a router Deposit to this
 * swap's vault, of its token (the zero address for a network's own coin), at least its amount, with its memo. `pending` while it isn't in a block yet.
 */
export async function checkThorDeposit(record: CardRecord): Promise<'ok' | 'pending' | 'mismatch'> {
  const coin = record.stable ? findCoin(`${record.stable.symbol}.${record.stable.chain}`) : undefined
  const chain = coin ? CHAINS[coin.chain] : undefined
  const chainId = chain && 'evmChainId' in chain ? (chain.evmChainId as number) : undefined
  if (!coin || !chainId || !record.depositTx || !record.router || !record.depositAddress) return 'mismatch'
  let receipt: Awaited<ReturnType<ReturnType<typeof chainClient>['getTransactionReceipt']>>
  try {
    receipt = await chainClient(chainId).getTransactionReceipt({ hash: record.depositTx as Hash })
  } catch {
    return 'pending'
  }
  if (receipt.status !== 'success') return 'mismatch'
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  for (const log of receipt.logs) {
    if (!same(log.address, record.router)) continue
    try {
      const event = decodeEventLog({ abi: ROUTER_EVENTS, data: log.data, topics: log.topics })
      const { to, asset, amount, memo } = event.args
      if (
        same(to, record.depositAddress) &&
        same(asset, coin.address ?? zeroAddress) &&
        amount >= BigInt(record.amountIn) &&
        memo === record.memo
      )
        return 'ok'
    } catch {}
  }
  return 'mismatch'
}
