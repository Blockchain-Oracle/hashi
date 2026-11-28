// The server bundle's stand-in for idb-keyval (the browser's IndexedDB store, used by apps/web's swap records).
// The server keeps swap records in its own files (engine/swaps.ts), so these never run.
const browserOnly = () => {
  throw new Error('IndexedDB is a browser store; the server keeps swaps in files')
}
export const get = browserOnly
export const set = browserOnly
export const del = browserOnly
export const entries = browserOnly
