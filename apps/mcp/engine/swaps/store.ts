// Swap files on disk (DATA_DIR/swaps, a persistent volume in production): one JSON file per swap, mode 600 in a
// folder of mode 700, since a file into PUSD or MUSD holds that swap's one-time trade key. Writes go through one
// lock per swap; the worker reads only the swaps still running; finished swaps are removed after a while.

import { mkdir, readdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { type CardRecord, isFinished } from './record'

const DATA_DIR = process.env.DATA_DIR ?? new URL('../data', import.meta.url).pathname
const SWAPS_DIR = join(DATA_DIR, 'swaps')
/** A finished swap is kept this long (the agent can still show it), then its file is removed. */
const KEEP_FINISHED_MS = 30 * 24 * 60 * 60_000
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const fileOf = (id: string) => join(SWAPS_DIR, `${id}.json`)

/** Refuses to start the server when swaps can't be saved (a volume missing or not writable). */
export async function checkStorage() {
  await mkdir(SWAPS_DIR, { recursive: true, mode: 0o700 })
  const probe = join(SWAPS_DIR, `.probe-${process.pid}`)
  await writeFile(probe, 'ok', { mode: 0o600 })
  await unlink(probe)
}

export async function saveSwap(record: CardRecord) {
  await mkdir(SWAPS_DIR, { recursive: true, mode: 0o700 })
  const tmp = `${fileOf(record.id)}.tmp`
  await writeFile(tmp, JSON.stringify(record), { mode: 0o600 })
  await rename(tmp, fileOf(record.id))
  if (isFinished(record)) running.delete(record.id)
  else running.add(record.id)
}

export async function loadSwap(id: string): Promise<CardRecord | undefined> {
  if (!ID.test(id)) return undefined
  try {
    return JSON.parse(await readFile(fileOf(id), 'utf8')) as CardRecord
  } catch {
    return undefined
  }
}

// ── one writer per swap ──────────────────────────────────────────────────────────────────────────────────────────
/**
 * The worker's step, a deposit the card reports and a cancel each read the file, change it and save it, so two at
 * once could save over each other (a deposit lost under an older record). Each waits for the one before.
 */
const locks = new Map<string, Promise<void>>()
export const isLocked = (id: string) => locks.has(id)

export async function exclusive<T>(id: string, work: () => Promise<T>): Promise<T> {
  const before = locks.get(id) ?? Promise.resolve()
  let release = () => {}
  const mine = new Promise<void>((resolve) => {
    release = resolve
  })
  const queue = before.then(() => mine)
  locks.set(id, queue)
  await before
  try {
    return await work()
  } finally {
    release()
    if (locks.get(id) === queue) locks.delete(id)
  }
}

// ── the swaps still running ──────────────────────────────────────────────────────────────────────────────────────
/** Ids of the swaps that aren't finished: the worker steps only these, never every file ever written. */
const running = new Set<string>()
export const runningSwaps = () => [...running]

/**
 * At start, before anything writes: clears half-written files a stop left behind, finds the running swaps, and
 * removes finished ones older than the keep time.
 */
export async function loadRunning() {
  const names = await readdir(SWAPS_DIR).catch(() => [] as string[])
  for (const name of names) if (name.endsWith('.tmp')) await rm(join(SWAPS_DIR, name), { force: true })
  for (const { id, record } of await everySwap()) if (!isFinished(record)) running.add(id)
  await pruneFinished()
}

/** Removes finished swaps older than the keep time (under each swap's lock, so none is written meanwhile). */
export async function pruneFinished() {
  const stale = (record: CardRecord | undefined) =>
    record !== undefined && isFinished(record) && Date.now() - record.updatedAt > KEEP_FINISHED_MS
  for (const { id, record } of await everySwap()) {
    if (!stale(record)) continue
    await exclusive(id, async () => {
      if (stale(await loadSwap(id))) await rm(fileOf(id), { force: true })
    })
  }
}

/** Every saved swap. Files mid-write (`.tmp`) are skipped: a save renames them into place. */
async function everySwap() {
  const names = await readdir(SWAPS_DIR).catch(() => [] as string[])
  const found: { id: string; record: CardRecord }[] = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const id = name.slice(0, -5)
    const record = await loadSwap(id)
    if (record) found.push({ id, record })
  }
  return found
}
