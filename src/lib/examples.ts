/** Which cards a template put in as examples, kept on this device, so they can be marked and cleared in one go. */
import { useSyncExternalStore } from 'react'
import type { ID, State } from './types'

const KEY = 'desk:examples'
type Map = Record<ID, ID[]>
const read = (): Map => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') as Map } catch { return {} } }
let cache = read(); const subs = new Set<() => void>()
const write = (m: Map) => { cache = m; try { localStorage.setItem(KEY, JSON.stringify(m)) } catch { /* private mode */ } subs.forEach(f => f()) }

export const rememberExamples = (space: ID, ids: ID[]) => { if (ids.length) write({ ...cache, [space]: ids }) }
export const forgetExamples = (space: ID) => { const { [space]: _, ...rest } = cache; void _; write(rest) }
/** The example cards still in this space. */
export const examplesIn = (s: State, space: ID) => (cache[space] ?? []).filter(id => s.cards.some(c => c.id === id && !c.archivedAt))
export const isExample = (id: ID) => Object.values(cache).some(l => l.includes(id))
export const useExamples = () => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => cache)
