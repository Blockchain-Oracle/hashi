/** A wallet kept outside React: extensions and phone sessions speak up whenever they like, and every screen reads the same. */
export interface WalletStore<T> {
  get: () => T
  set: (next: Partial<T>) => void
  subscribe: (listener: () => void) => () => void
}

export function walletStore<T extends object>(initial: T): WalletStore<T> {
  let state = initial
  const listeners = new Set<() => void>()
  return {
    get: () => state,
    set: (next) => {
      const keys = Object.keys(next) as (keyof T)[]
      if (keys.every((key) => Object.is(state[key], next[key]))) return
      state = { ...state, ...next }
      for (const listener of listeners) listener()
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

/** Browser storage, which private windows and strict settings can refuse. */
export function readStored(key: string): string | undefined {
  try {
    return window.localStorage.getItem(key) ?? undefined
  } catch {
    return undefined
  }
}

export function writeStored(key: string, value: string | undefined) {
  try {
    if (value === undefined) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, value)
  } catch {
    // Not remembered: the wallet is asked for again after a reload.
  }
}
