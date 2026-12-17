/* Your own calendars, shown beside your work. Only you see them, and they're only ever read. */
import { useSyncExternalStore } from 'react'
import { api, getAuth, onAuth } from './auth'
import { kvGet, kvSet } from './db'
import { addDays, keyOf } from './dates'

export interface Happening { id: string; title: string; start: number; end: number; day?: string; last?: string; where?: string; cal: string }
export interface Calendar { id: string; name: string; host: string; at: number | null; why: string | null; events: Omit<Happening, 'cal'>[] }
let cals: Calendar[] = [], byDay = new Map<string, Happening[]>()
const subs = new Set<() => void>()
function set(c: Calendar[]) {
  cals = c; byDay = new Map(); const put = (k: string, e: Happening) => { const l = byDay.get(k); if (l) l.push(e); else byDay.set(k, [e]) }
  for (const x of c) for (const e of x.events) { const h = { ...e, cal: x.name }; if (e.day) for (let k = e.day, n = 0; k <= (e.last ?? e.day) && n < 60; k = addDays(k, 1), n++) put(k, h); else put(keyOf(new Date(e.start)), h) }
  for (const l of byDay.values()) l.sort((a, b) => Number(!!b.day) - Number(!!a.day) || a.start - b.start); subs.forEach(f => f())
}
const hear = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const useCalendars = () => useSyncExternalStore(hear, () => cals, () => cals)
/** What's on, by day. */
export const useOn = () => useSyncExternalStore(hear, () => byDay, () => byDay)
export async function refreshCalendars() { if (!getAuth()) return set([]); try { const c = await api<Calendar[]>('me/calendars'); set(c); void kvSet('calendars', c) } catch { /* offline: what we had */ } }
export function startCalendars() {
  void kvGet('calendars').then(c => { if (getAuth() && c && !cals.length) set(c as unknown as Calendar[]) }).finally(() => void refreshCalendars())
  onAuth(() => { if (!getAuth()) void kvSet('calendars', []); void refreshCalendars() }); setInterval(() => { if (document.visibilityState === 'visible' && cals.length) void refreshCalendars() }, 900_000)
}
