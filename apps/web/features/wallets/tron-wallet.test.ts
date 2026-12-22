import { beforeEach, describe, expect, it, vi } from 'vitest'

type Answer = { yes: (address: string) => void; no: (message: string) => void }
/** Each question the pretend wallet was asked, in order. */
const { asked } = vi.hoisted(() => ({ asked: [] as Answer[] }))

vi.mock('@tronweb3/tronwallet-adapter-metamask-tron', () => ({
  // As the real ones do: an open question is shared with whoever connects next.
  MetaMaskAdapter: class {
    address: string | null = null
    connecting = false
    readyState = 'Found'
    listeners: (() => void)[] = []
    open: Promise<void> | undefined
    get connected() {
      return this.address !== null
    }
    on(_: string, listener: () => void) {
      this.listeners.push(listener)
    }
    connect() {
      this.connecting = true
      this.open ??= new Promise<void>((resolve, reject) => {
        const end = () => {
          this.connecting = false
          this.open = undefined
        }
        asked.push({
          yes: (address) => {
            end()
            this.address = address
            for (const tell of this.listeners) tell()
            resolve()
          },
          no: (message) => {
            end()
            reject(new Error(message))
          },
        })
      })
      return this.open
    }
    async disconnect() {
      this.address = null
      for (const tell of this.listeners) tell()
    }
  },
}))

const settled = () => new Promise((resolve) => setTimeout(resolve, 5))

describe('connecting a Tron wallet', () => {
  let tron: typeof import('./tron-wallet')
  beforeEach(async () => {
    asked.length = 0
    vi.resetModules()
    tron = await import('./tron-wallet')
  })
  const metamask = () => tron.TRON_WALLETS[0]

  it('says a no plainly, and changes nothing', async () => {
    const answer = tron.connectTron(metamask())
    await settled()
    asked[0]?.no('User rejected the request.')
    expect(await answer).toMatchObject({ why: 'cancelled' })
    expect(tron.tronStore.get().address).toBeUndefined()
  })

  it('asks the wallet afresh on Try again, and takes that answer', async () => {
    const first = tron.connectTron(metamask())
    await settled()
    const second = tron.connectTron(metamask())
    await settled()
    expect(asked).toHaveLength(2)
    asked[1]?.yes('TSecond')
    expect(await second).toBeUndefined()
    expect(tron.tronStore.get()).toMatchObject({ address: 'TSecond', returning: false })

    // The first window, answered late with another account: not listened to any more.
    asked[0]?.yes('TFirst')
    expect(await first).toBeNull()
    expect(tron.tronStore.get().address).toBe('TSecond')
  })

  it('also takes the first window when that is the one answered', async () => {
    void tron.connectTron(metamask())
    await settled()
    const second = tron.connectTron(metamask())
    await settled()
    asked[0]?.yes('TFirst')
    expect(await second).toBeUndefined()
    expect(tron.tronStore.get().address).toBe('TFirst')
    tron.disconnectTron()
    expect(tron.tronStore.get()).toEqual(tron.TRON_NONE)
  })

  it('takes nothing from a wallet the person walked away from', async () => {
    const answer = tron.connectTron(metamask())
    await settled()
    tron.leaveTron()
    asked[0]?.yes('TFirst')
    expect(await answer).toBeNull()
    expect(tron.tronStore.get().chosen).toBeUndefined()
  })
})
