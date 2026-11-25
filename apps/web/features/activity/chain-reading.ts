import { blockTime, getTip, transactionHeight } from '@/lib/bch/electrum'
import { NEAR_BCH_CONFIRMATIONS } from '@/lib/constants/limits'
import type { SwapRecord } from '@/lib/engine/swap'
import type { ChainReading } from './progress'

/**
 * Whether a swap's tracker counts Bitcoin Cash blocks: one coming out of Bitcoin Cash through NEAR Intents, its BCH
 * sent and not yet swapped. NEAR takes the deposit after a number of blocks, so the tracker counts them live.
 */
export function countsBlocks<R extends SwapRecord>(
  record: R | null | undefined,
): record is R & { bchTxid: string } {
  return (
    record?.direction === 'out' &&
    record.provider === 'near' &&
    Boolean(record.bchTxid) &&
    (record.status === 'deposit-sent' || record.status === 'bridging')
  )
}

/**
 * The Bitcoin Cash chain around a swap's own BCH deposit, from Electrum: the tip, the deposit's block, and when the
 * block NEAR waits for was mined (the tracker counts NEAR's own wait from it). Read by the site's tracker and by
 * Hashi's MCP server alike.
 */
export async function readDepositChain(bchTxid: string): Promise<ChainReading> {
  const [tip, depositHeight] = await Promise.all([getTip(), transactionHeight(bchTxid)])
  const confirmed = depositHeight ? depositHeight + NEAR_BCH_CONFIRMATIONS - 1 : undefined
  const confirmedAt = confirmed && tip.height >= confirmed ? await blockTime(confirmed) : undefined
  return {
    tip: tip.height,
    tipAt: tip.at,
    ...(depositHeight === undefined ? {} : { depositHeight }),
    ...(confirmedAt === undefined ? {} : { confirmedAt }),
  }
}
