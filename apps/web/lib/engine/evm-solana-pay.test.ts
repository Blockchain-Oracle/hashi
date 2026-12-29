import { erc20Abi, getContractError, InternalRpcError, UserRejectedRequestError } from 'viem'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ASKED_CHECK_MS, ASKED_MARGIN_MS, EVM_SOLANA_ASKED_MS } from '@/lib/constants/limits'

vi.mock('@/lib/evm/actions', () => ({
  approveIfNeeded: vi.fn(),
  ensureChain: vi.fn(),
  heldAt: vi.fn(),
  inFlight: vi.fn(),
  signUsdcTransferAuthorization: vi.fn(),
  thorDeposit: vi.fn(),
  transferCoin: vi.fn(),
}))
vi.mock('@/lib/solana/rpc', () => ({ getLamports: vi.fn(), getSplBalance: vi.fn() }))
vi.mock('@/lib/providers/near', async (real) => ({
  ...(await real<typeof import('@/lib/providers/near')>()),
  getNearStatus: vi.fn(),
  submitNearDeposit: vi.fn(async () => {}),
}))

import { ensureChain, heldAt, inFlight, signUsdcTransferAuthorization, transferCoin } from '@/lib/evm/actions'
import { getNearStatus, submitNearDeposit } from '@/lib/providers/near'
import { getSplBalance } from '@/lib/solana/rpc'
import { cancellable } from './expiry'
import { mayHavePaid } from './outside-pay'
import { checkBridge, followDeposit, sendDeposit, settlePending } from './runner'
import { isAsked, type SwapRecord } from './swap'

/**
 * 29 Dec 2026: 0.82 USDT was paid from BNB Chain, the page never got the wallet's answer, and the swap sat at "Approve
 * the deposit" with the approve button still there while NEAR finished its side.
 */

const NOW = Date.parse('2026-12-29T20:00:31Z')
const HASH = `0x${'b4'.repeat(32)}` as const
const DEPOSIT = `0x${'07'.repeat(20)}`
const OWNER = `0x${'e3'.repeat(20)}` as const
const AMOUNT = 820_000_000_000_000_000n
const base: SwapRecord = {
  id: 'bnb',
  createdAt: NOW,
  updatedAt: NOW,
  provider: 'near',
  direction: 'in',
  stable: { chain: 'bsc', symbol: 'USDT' },
  bchAsset: 'BCH',
  amountIn: AMOUNT.toString(),
  approvals: 0,
  addresses: { stableSide: OWNER, bchPlain: 'bitcoincash:q', bchToken: 'bitcoincash:z' },
  depositAddress: DEPOSIT,
  bridgeQuote: { quoteRequest: { deadline: new Date(NOW + 3_600_000).toISOString() } },
  status: 'quoted',
  events: [],
}
const log = () => {}
const nearSays = (status: string, hash?: string) =>
  ({
    status,
    statusText: status,
    updatedAt: new Date(NOW).toISOString(),
    swapDetails: { originChainTxHashes: hash ? [{ hash }] : [] },
  }) as never
/** What wagmi throws for a transfer: the wallet's error inside viem's own. */
const fromWallet = (cause: Error) =>
  getContractError(cause as never, { abi: erc20Abi, functionName: 'transfer', args: [], address: OWNER })

/** What the browser has saved, in order: all that is left once the page is gone. */
let saved: SwapRecord[]
const options = { checkpoint: async (r: SwapRecord) => void saved.push(r) }
const last = () => saved.at(-1) as SwapRecord

async function finish<T>(step: Promise<T>): Promise<T> {
  let over = false
  const mark = () => {
    over = true
  }
  step.then(mark, mark)
  while (!over) await vi.advanceTimersByTimeAsync(1_000)
  return step
}
const failure = (step: Promise<unknown>) =>
  finish(
    step.then(
      () => new Error('it did not fail'),
      (e: Error) => e,
    ),
  )
const pay = (record = base) => sendDeposit(record, {}, log, options)
const silent = () => new Promise<never>(() => {})

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  saved = []
  vi.mocked(getNearStatus).mockResolvedValue(nearSays('PENDING_DEPOSIT'))
  vi.mocked(submitNearDeposit).mockResolvedValue(undefined as never)
  vi.mocked(heldAt).mockResolvedValue(0n)
  vi.mocked(inFlight).mockResolvedValue(false)
  vi.mocked(getSplBalance).mockResolvedValue(0n)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

describe('an EVM wallet paying NEAR', () => {
  it('saves the swap before the wallet is asked, then takes its answer', async () => {
    vi.mocked(transferCoin).mockImplementation(async () => {
      expect(isAsked(last())).toBe(true)
      return HASH
    })
    const next = await finish(pay())
    expect(next).toMatchObject({ status: 'deposit-sent', depositTx: HASH, approvals: 1 })
    expect(next.sending).toBeUndefined()
    expect(submitNearDeposit).toHaveBeenCalledWith(HASH, DEPOSIT)
  })

  it('finds a payment whose page was gone before the wallet answered, and never asks for a second', async () => {
    vi.mocked(transferCoin).mockImplementation(silent)
    void pay().catch(() => {})
    await vi.advanceTimersByTimeAsync(1_000)
    const reopened = last()
    expect(reopened.status).toBe('quoted')

    // The coins are at the address; NEAR has not noticed them yet.
    vi.mocked(heldAt).mockResolvedValue(AMOUNT)
    const next = await settlePending(reopened, options, log)
    expect(next).toMatchObject({ status: 'deposit-sent', approvals: 1 })
    expect(transferCoin).toHaveBeenCalledTimes(1)

    // NEAR names the transaction once it works on it.
    vi.mocked(getNearStatus).mockResolvedValue(nearSays('PROCESSING', HASH))
    expect(await checkBridge({ ...next, bchBefore: [] }, log)).toMatchObject({
      status: 'bridging',
      depositTx: HASH,
    })
  })

  it('carries on by itself when the answer never comes to an open page', async () => {
    vi.mocked(transferCoin).mockImplementation(() => {
      vi.mocked(getNearStatus).mockResolvedValue(nearSays('PROCESSING', HASH))
      return silent()
    })
    expect(await finish(pay())).toMatchObject({ status: 'deposit-sent', depositTx: HASH })
    expect(Date.now() - NOW).toBeLessThanOrEqual(ASKED_CHECK_MS + 1_000)
  })

  it('asks again at once after a no', async () => {
    const no = fromWallet(new UserRejectedRequestError(new Error('User rejected the request.')))
    vi.mocked(transferCoin).mockRejectedValueOnce(no).mockResolvedValueOnce(HASH)
    const { message } = await failure(pay())
    expect(message).toBe('You declined in your wallet. Nothing was sent.')
    expect(mayHavePaid(message)).toBe(false)
    expect(last().sending).toBeUndefined()
    const tapped = Date.now()
    expect((await finish(pay(last()))).depositTx).toBe(HASH)
    expect(Date.now() - tapped).toBeLessThanOrEqual(1_000)
  })

  it('reads the address before it asks again, also after a no', async () => {
    const no = fromWallet(new UserRejectedRequestError(new Error('User rejected the request.')))
    vi.mocked(transferCoin).mockRejectedValue(no)
    await failure(pay())
    vi.mocked(heldAt).mockResolvedValue(AMOUNT)
    expect((await finish(pay(last()))).status).toBe('deposit-sent')
    expect(transferCoin).toHaveBeenCalledTimes(1)
  })

  it('does not take a closed wallet window for a no: the payment gets time to show first', async () => {
    const closed = fromWallet(new UserRejectedRequestError(new Error('Request rejected')))
    vi.mocked(transferCoin).mockRejectedValue(closed)
    const { message } = await failure(pay())
    expect(message).toContain('closed before it answered')
    expect(mayHavePaid(message)).toBe(true)
    // Approved just before the window closed: it reaches a block ten seconds later.
    setTimeout(() => vi.mocked(heldAt).mockResolvedValue(AMOUNT), 10_000)
    expect((await finish(pay(last()))).status).toBe('deposit-sent')
    expect(transferCoin).toHaveBeenCalledTimes(1)
  })

  it('asks for nothing while the account has a transaction no block holds yet', async () => {
    vi.mocked(transferCoin).mockImplementation(silent)
    void pay().catch(() => {})
    await vi.advanceTimersByTimeAsync(1_000)
    const reopened = last()
    vi.setSystemTime(NOW + EVM_SOLANA_ASKED_MS + ASKED_MARGIN_MS + 2_000)
    vi.mocked(inFlight).mockResolvedValue(true)
    expect((await failure(pay(reopened))).message).toContain("can't tell yet")
    const { message } = await failure(pay({ ...base, askedAt: NOW }))
    expect(message).toContain('waiting for the network')
    expect(mayHavePaid(message)).toBe(true)
    expect(transferCoin).toHaveBeenCalledTimes(1)
    // Past the quote nothing more is asked for this swap, so an unrelated transaction does not hold it.
    vi.setSystemTime(NOW + 3_700_000)
    expect((await settlePending(reopened, options, log)).sending).toBeUndefined()
  })

  it('can be closed while its network cannot be read, on NEAR’s word', async () => {
    const asked = { ...base, askedAt: NOW }
    vi.mocked(heldAt).mockRejectedValue(new Error('429'))
    expect(await followDeposit(asked, log)).toBe(asked)
    vi.mocked(getNearStatus).mockRejectedValue(new Error('offline'))
    expect((await failure(followDeposit(asked, log))).message).toBe('offline')
  })

  it('says there is too little to pay with, and lets go', async () => {
    vi.mocked(transferCoin).mockRejectedValue(
      fromWallet(new InternalRpcError(new Error('insufficient funds for gas * price + value'))),
    )
    expect((await failure(pay())).message).toBe('Not enough balance (or gas) for this deposit.')
    expect(last().sending).toBeUndefined()
  })

  it('takes no other error for proof that nothing was sent: the wallet is not asked again', async () => {
    vi.mocked(transferCoin).mockRejectedValue(fromWallet(new InternalRpcError(new Error('Internal error'))))
    expect((await failure(pay())).message).toContain("can't tell yet")
    expect(isAsked(last())).toBe(true)
    expect(cancellable(last())).toBe(true)
    expect((await failure(pay(last()))).message).toContain("can't tell yet")
    expect(transferCoin).toHaveBeenCalledTimes(1)
  })

  it('lets go once the request ran out, but only when the network and NEAR both show nothing', async () => {
    vi.mocked(transferCoin).mockImplementation(silent)
    void pay().catch(() => {})
    await vi.advanceTimersByTimeAsync(1_000)
    const reopened = last()
    vi.setSystemTime(NOW + EVM_SOLANA_ASKED_MS + ASKED_MARGIN_MS + 2_000)

    // NEAR empties the address once it has the coins: nothing there says nothing without NEAR.
    vi.mocked(getNearStatus).mockRejectedValue(new Error('offline'))
    expect((await failure(settlePending(reopened, options, log))).message).toContain('cannot reach BNB Chain')
    vi.mocked(getNearStatus).mockResolvedValue(nearSays('PENDING_DEPOSIT'))
    vi.mocked(heldAt).mockRejectedValue(new Error('429'))
    expect((await failure(settlePending(reopened, options, log))).message).toContain('cannot reach BNB Chain')

    vi.mocked(heldAt).mockResolvedValue(0n)
    const open = await settlePending(reopened, options, log)
    expect(open).toMatchObject({ status: 'quoted', askedAt: expect.any(Number) })
    expect(open.sending).toBeUndefined()
  })

  it('waits for the answer as long as its page is open', async () => {
    const late = EVM_SOLANA_ASKED_MS * 3
    vi.mocked(transferCoin).mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve(HASH), late)),
    )
    expect(await finish(pay())).toMatchObject({ status: 'deposit-sent', depositTx: HASH })
    expect(Date.now()).toBeGreaterThanOrEqual(NOW + late)
  })

  it('finds the payment of a swap saved before Hashi kept that a wallet was asked', async () => {
    vi.setSystemTime(NOW + 26 * 60_000)
    vi.mocked(getNearStatus).mockResolvedValue(nearSays('SUCCESS', HASH))
    expect(await finish(pay())).toMatchObject({ status: 'deposit-sent', depositTx: HASH })
    expect(transferCoin).not.toHaveBeenCalled()
  })

  it('saves nothing when the wallet will not change network: it was never asked to pay', async () => {
    vi.mocked(ensureChain).mockRejectedValue(new UserRejectedRequestError(new Error('no')))
    await failure(pay())
    expect(saved).toEqual([])
    expect(transferCoin).not.toHaveBeenCalled()
  })
})

describe('USDC on Base without gas, sent by the relayer', () => {
  const gasless: SwapRecord = {
    ...base,
    stable: { chain: 'base', symbol: 'USDC' },
    amountIn: '820000',
    gasless: true,
  }
  beforeEach(() => {
    vi.mocked(signUsdcTransferAuthorization).mockResolvedValue({
      signature: '0x',
      v: 27,
      r: '0x1',
      s: '0x2',
    })
  })

  it('stays open when the relayer’s answer is lost: it may have sent it', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    expect((await failure(pay(gasless))).message).toContain("can't tell yet")
    expect(isAsked(last())).toBe(true)
    vi.mocked(heldAt).mockResolvedValue(820_000n)
    expect((await settlePending(last(), options, log)).status).toBe('deposit-sent')
  })

  it('lets go when the relayer says no, or nothing was signed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(Response.json({ error: 'Too many requests' }, { status: 429 })),
    )
    expect((await failure(pay(gasless))).message).toBe('Too many requests')
    expect(last().sending).toBeUndefined()
    vi.mocked(signUsdcTransferAuthorization).mockRejectedValue(new Error('session closed'))
    expect((await failure(pay(gasless))).message).toBe('session closed')
    expect(last().sending).toBeUndefined()
  })
})

describe('a Solana wallet paying NEAR', () => {
  const onSolana: SwapRecord = {
    ...base,
    stable: { chain: 'solana', symbol: 'USDC' },
    amountIn: '820000',
  }

  it('does not read “already processed” as not sent', async () => {
    const send = vi
      .fn()
      .mockRejectedValue(
        new Error('Transaction simulation failed: This transaction has already been processed'),
      )
    const step = sendDeposit(onSolana, { solana: { send } }, log, options)
    expect((await failure(step)).message).toContain("can't tell yet")
    expect(isAsked(last())).toBe(true)
  })

  it('finds the payment at its address after a lost answer', async () => {
    const send = vi.fn(async () => {
      expect(isAsked(last())).toBe(true)
      throw new Error('disconnected')
    })
    const step = sendDeposit(onSolana, { solana: { send } }, log, options)
    expect((await failure(step)).message).toContain("can't tell yet")
    vi.mocked(getSplBalance).mockResolvedValue(820_000n)
    expect((await settlePending(last(), options, log)).status).toBe('deposit-sent')
    expect(send).toHaveBeenCalledTimes(1)
  })
})
