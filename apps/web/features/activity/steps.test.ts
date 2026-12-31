import { describe, expect, it } from 'vitest'
import { advance, CANCELLED_NOTE, type SwapRecord } from '@/lib/engine/swap'
import { headline, trackerSteps } from './steps'

const base: SwapRecord = {
  id: 'test',
  createdAt: 0,
  updatedAt: 0,
  provider: 'near',
  direction: 'in',
  stable: { chain: 'base', symbol: 'USDC' },
  bchAsset: 'PUSD',
  amountIn: '3000000',
  approvals: 0,
  addresses: { stableSide: '0x1', bchPlain: 'bitcoincash:q', bchToken: 'bitcoincash:z' },
  depositAddress: '0xdeposit',
  status: 'quoted',
  events: [],
}

const states = (record: SwapRecord) => trackerSteps(record, 0).map((s) => [s.id, s.state])

describe('tracker steps', () => {
  it('asks for the deposit first', () => {
    expect(states(base)).toEqual([
      ['deposit', 'active'],
      ['bridge', 'pending'],
      ['arrive', 'pending'],
      ['cauldron', 'pending'],
    ])
    expect(headline(base).close).toBe('Nothing has been sent yet.')
  })

  it('does not ask to approve a deposit that was found paid, before its transaction is known', () => {
    const found = advance(base, 'deposit-sent', 'sent')
    expect(trackerSteps(found, 0)[0]).toMatchObject({ state: 'done', detail: expect.stringMatching(/^On /) })
  })

  it('waits on the Cauldron approval once BCH has arrived', () => {
    const sent = advance({ ...base, depositTx: '0xabc' }, 'deposit-sent', 'sent')
    const arrived = advance({ ...sent, bchTxid: 'f00d' }, 'bch-arrived', 'BCH delivered')
    expect(states(arrived)).toEqual([
      ['deposit', 'done'],
      ['bridge', 'done'],
      ['arrive', 'done'],
      ['cauldron', 'active'],
    ])
    expect(headline(arrived).title).toBe('One approval left')
  })

  it('ends an unstarted swap whose quote ran out as expired', () => {
    const expired = advance(base, 'expired', 'The quote ran out before anything was sent')
    const steps = trackerSteps(expired, 0)
    expect(steps[0]?.state).toBe('failed')
    expect(steps.at(-1)).toMatchObject({ id: 'end', title: 'The quote expired', state: 'failed' })
    expect(headline(expired).title).toBe('Quote expired')
  })

  it('says a cancelled swap was cancelled, not that its quote expired', () => {
    const cancelled = advance(base, 'expired', CANCELLED_NOTE)
    expect(headline(cancelled)).toEqual({ title: 'Swap cancelled', close: 'Nothing was sent.' })
    expect(trackerSteps(cancelled, 0).at(-1)).toMatchObject({
      id: 'end',
      title: 'You cancelled it',
      detail: 'Nothing was sent.',
    })
  })

  it('links the bridge only once a deposit is out: before that there is no transaction to view', () => {
    const bridge = (record: SwapRecord) => trackerSteps(record, 0).find((s) => s.id === 'bridge')
    expect(bridge(base)?.href).toBeUndefined()
    expect(bridge(advance({ ...base, depositTx: '0xabc' }, 'deposit-sent', 'sent'))?.href).toContain(
      '0xdeposit',
    )
  })

  it('never says nothing was sent while a send is unresolved', () => {
    const sending: SwapRecord = {
      ...base,
      sending: { stage: 'deposit', raw: '0200', status: 'deposit-sent', note: 'x', patch: {} },
    }
    expect(headline(sending).title).toBe('Checking your last approval')
    expect(headline(sending).close).not.toContain('Nothing')
  })

  it('waits for a wallet that sends by itself, and never says its payment did not happen', () => {
    const asked: SwapRecord = {
      ...base,
      stable: { chain: 'ton', symbol: 'USDT' },
      sending: {
        stage: 'deposit',
        raw: '',
        status: 'deposit-sent',
        note: 'x',
        patch: {},
        outside: { kind: 'asked', until: 1 },
      },
    }
    expect(headline(asked).title).toBe('Waiting for your TON wallet')
    expect(headline(asked).close).not.toContain('Nothing')
  })

  it('after selling PUSD, asks only for sending the BCH on', () => {
    const sold = advance(
      {
        ...base,
        direction: 'out',
        stable: { chain: 'ethereum', symbol: 'USDC' },
        cauldronTxid: 'ab'.repeat(32),
      },
      'quoted',
      'Sold PUSD on Cauldron',
    )
    expect(states(sold).slice(0, 2)).toEqual([
      ['sell', 'done'],
      ['deposit', 'active'],
    ])
    expect(headline(sold).title).toBe('Send the BCH to NEAR Intents')
  })

  it('sells PUSD and pays NEAR in one step when the sale is the deposit', () => {
    const quoted: SwapRecord = {
      ...base,
      direction: 'out',
      bridgeQuote: { quoteRequest: { swapType: 'FLEX_INPUT' } },
    }
    expect(states(quoted).slice(0, 2)).toEqual([
      ['deposit', 'active'],
      ['bridge', 'pending'],
    ])
    expect(trackerSteps(quoted, 0)[0]?.title).toMatch(/^Sell .* on Cauldron, paying NEAR Intents$/)
    const sent = advance(
      { ...quoted, bchTxid: 'beef' },
      'deposit-sent',
      'Sale and deposit in one transaction',
    )
    expect(states(sent).slice(0, 2)).toEqual([
      ['deposit', 'done'],
      ['bridge', 'active'],
    ])
  })

  it('marks where a refunded swap stopped and says why', () => {
    const sent = advance({ ...base, depositTx: '0xabc' }, 'deposit-sent', 'sent')
    const refunded = advance(sent, 'refunded', 'Deadline passed', { refundedAmount: '24990000' })
    // Where it stopped, then the money back: nothing that never happened is listed between them.
    expect(states(refunded)).toEqual([
      ['deposit', 'done'],
      ['bridge', 'failed'],
      ['end', 'done'],
    ])
    expect(trackerSteps(refunded, 0).at(-1)).toMatchObject({
      title: '24.99 USDC back with you',
      detail: 'Deadline passed',
    })
  })

  it('says that a refunded sale of PUSD came back as BCH, and nothing of the kind for plain BCH', () => {
    const sale: SwapRecord = { ...base, direction: 'out', bchAsset: 'PUSD', amountIn: '520' }
    const sent = advance({ ...sale, bchTxid: 'beef' }, 'deposit-sent', 'sent')
    expect(headline(advance(sent, 'refunded', 'Deadline passed'))).toEqual({
      title: 'Refunded',
      close: 'Your PUSD had been sold for BCH, so it came back to your wallet as BCH.',
    })
    const plain = advance({ ...sent, bchAsset: 'BCH' }, 'refunded', 'Deadline passed')
    expect(headline(plain).close).toBe('Your deposit went back to the refund address.')
  })

  it('never says that the bridge delivers while it waits for a price, or sends the BCH back', () => {
    const sale: SwapRecord = { ...base, direction: 'out', bchAsset: 'PUSD', amountIn: '520' }
    const bridging = advance({ ...sale, bchTxid: 'beef' }, 'bridging', 'NEAR Intents is swapping')
    expect(headline(bridging).close).toContain('the bridge delivers on its own')
    expect(headline(bridging, 'returning').title).toBe('Your BCH is coming back')
    expect(headline(bridging, 'price')).toMatchObject({
      title: 'Waiting for the price',
      close: expect.stringContaining('or your BCH comes back'),
    })
    // Over by itself: what it was waiting for no longer matters.
    expect(headline(advance(bridging, 'completed', 'done'), 'price').title).not.toContain('Waiting')
  })

  it('walks a reverse swap of plain BCH without a Cauldron step', () => {
    const reverse: SwapRecord = { ...base, direction: 'out', bchAsset: 'BCH', amountIn: '100000' }
    const sent = advance({ ...reverse, bchTxid: 'beef' }, 'deposit-sent', 'BCH deposit sent')
    expect(states(sent)).toEqual([
      ['deposit', 'done'],
      ['bridge', 'active'],
      ['arrive', 'pending'],
    ])
    expect(headline(sent).close).toContain('Safe to close')
  })
})

describe('a swap that stays on Bitcoin Cash', () => {
  const local: SwapRecord = {
    id: 'local',
    createdAt: 0,
    updatedAt: 0,
    provider: 'cauldron',
    direction: 'local',
    bchFrom: 'PUSD',
    bchAsset: 'MUSD',
    amountIn: '1000',
    approvals: 0,
    addresses: { bchPlain: 'bitcoincash:q', bchToken: 'bitcoincash:z' },
    status: 'quoted',
    events: [],
  }

  it('is one Cauldron trade, then the asset arrives', () => {
    expect(states(local)).toEqual([
      ['swap', 'active'],
      ['arrive', 'pending'],
    ])
    expect(trackerSteps(local, 0)[0]?.title).toBe('Swap 10 PUSD for MUSD on Cauldron')
    expect(headline(local).title).toBe('Approve the swap')
  })

  it('shows what arrived once the trade is out', () => {
    const done = advance(local, 'completed', 'Swapped', {
      cauldronTxid: 'ab'.repeat(32),
      receivedAmount: '974',
    })
    expect(states(done)).toEqual([
      ['swap', 'done'],
      ['arrive', 'done'],
    ])
    expect(trackerSteps(done, 0)[1]?.detail).toBe('9.74 MUSD')
    expect(headline(done).title).toBe('Swap complete')
  })
})
