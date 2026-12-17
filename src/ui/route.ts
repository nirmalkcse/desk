import { useSyncExternalStore } from 'react'

/** Routes are plain hashes: #desk, #logbook, #drawer, #s-<spaceId>. */
const read = () => location.hash.replace(/^#/, '') || 'desk'
export const useRoute = () => useSyncExternalStore(
  f => { addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) },
  read, () => 'desk',
)
export const go = (r: string) => { if (read() !== r) location.hash = r }
