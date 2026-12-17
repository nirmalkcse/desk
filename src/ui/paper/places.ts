/*
 * Where you've stuck your notes. A note without a place sits in the row on your desk; one with a
 * place stays exactly where you put it, on whichever page that was. Only on this device: it's
 * your desk, not the team's.
 */
import { useSyncExternalStore } from 'react'

/** page: the route it's on. x: left edge, in px from the middle of the page (so it holds when the window changes size). y: from the top. */
export interface Place { page: string; x: number; y: number; r: number; w: number; z: number }
const KEY = 'desk:stuck'
type Places = Record<string, Place>
const read = (): Places => {
  try { return Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Places).map(([k, p]) => [k, { ...p, page: p.page ?? 'desk' }])) } catch { return {} }
}
let places = read()
/** The note in your hand, if any: it isn't anywhere else meanwhile. */
let held: string | null = null
const subs = new Set<() => void>()
const listen = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
const tell = () => subs.forEach(f => f())
const set = (p: Places) => { places = p; try { localStorage.setItem(KEY, JSON.stringify(p)) } catch { /* storage blocked */ } tell() }

// Moved or tidied in another tab: the same here, so the two never disagree.
if (typeof window !== 'undefined') addEventListener('storage', e => { if (e.key === KEY) { places = read(); tell() } })

export const getPlaces = () => places
export const usePlaces = () => useSyncExternalStore(listen, getPlaces, getPlaces)
export const useHeld = () => useSyncExternalStore(listen, () => held, () => held)
export const hold = (id: string | null) => { held = id; tell() }

/** Let go of this one. If you've already picked up another, that one stays in your hand. */
export const release = (id: string) => { if (held === id) hold(null) }

/** The last note you put down lies on top. */
export function stick(id: string, p: Omit<Place, 'z'>) {
  const z = 1 + Math.max(0, ...Object.values(places).map(q => q.z))
  // Keep the newest few hundred; old tasks come and go.
  const kept = Object.entries(places).filter(([k]) => k !== id).sort((a, b) => b[1].z - a[1].z).slice(0, 300)
  set({ ...Object.fromEntries(kept), [id]: { ...p, z } })
}
export function unstick(ids: string[]) { const p = { ...places }; ids.forEach(i => delete p[i]); set(p) }
/** Put several back exactly as they were. */
export const putBack = (was: (readonly [string, Place])[]) => set({ ...places, ...Object.fromEntries(was) })
/** Pages that take notes. */
export const takesNotes = (route: string) => /^(desk|logbook|s-.+|room-.+)$/.test(route)
