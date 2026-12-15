import { useSyncExternalStore } from 'react'

/** The same line Tailwind's `max-sm:` draws, so a script and a class never disagree about what a phone is. */
const PHONE = '(width < 40rem)'

function subscribe(onChange: () => void) {
  const media = window.matchMedia(PHONE)
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

/**
 * Whether the screen is phone-sized. The server cannot know, so its render says no; everything that asks (windows,
 * menus) opens only after a tap, long past hydration.
 */
export function useIsPhone(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(PHONE).matches,
    () => false,
  )
}
