import { expect, it } from 'vitest'
import { alone } from './asks'

it('lets one tab at a time run a step of a swap', async () => {
  let finish: (value: string) => void = () => {}
  const first = alone('swap', () => new Promise<string>((resolve) => (finish = resolve)))
  await new Promise((resolve) => setTimeout(resolve, 5))
  let ran = false
  const second = alone('swap', async () => {
    ran = true
  })
  await expect(second).rejects.toThrow('another tab')
  expect(ran).toBe(false)
  expect(await alone('another swap', async () => 'free')).toBe('free')
  finish('done')
  expect(await first).toBe('done')
  expect(await alone('swap', async () => 'free again')).toBe('free again')
})
