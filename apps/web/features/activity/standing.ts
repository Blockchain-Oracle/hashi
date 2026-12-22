import { isTerminal, type SwapRecord } from '@/lib/engine/swap'
import { clock } from './progress'
import { secondsLeft } from './steps'
import { statusPill } from './tracker'
import { ago } from './use-recheck'

/** Where a swap stands, in a few words: the time left while it travels, what it needs, or how it ended. */
export function standing(record: SwapRecord, now: number): { text: string; tone: string } {
  const left = secondsLeft(record, now)
  if (left !== undefined)
    return { text: left > 0 ? `${clock(left * 1000)} left` : 'On its way', tone: 'text-primary' }
  if (record.status === 'quoted')
    return {
      text: record.selfSend ? 'Waiting for your coins' : 'Waiting for your approval',
      tone: 'text-(--warning)',
    }
  const { label } = statusPill(record)
  if (!isTerminal(record)) return { text: label, tone: 'text-(--warning)' }
  return {
    text: `${label} · ${ago(record.updatedAt, now)}`,
    tone: record.status === 'completed' ? 'text-(--success)' : 'text-muted-foreground',
  }
}
