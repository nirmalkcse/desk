/*
 * Where Desk keeps things on this device: IndexedDB first, localStorage as a fallback, memory if both
 * are blocked (private windows and some embedded frames refuse storage).
 *
 * Cards live in 256 drawers, so finishing one rewrites one small drawer, not everything you own.
 * History is added to the end and never rewritten. Each write reads the drawer first, so two tabs
 * changing different cards never undo each other. Older versions kept everything in one record
 * ("state"); it's moved over once, and that record is left where it was as a safety copy.
 */
import type { Card, ID, LogEvent, State } from './types'

const DB = 'desk', STORE = 'kv', OLD = 'state', META = 'meta', LS = 'desk:state', DRAWERS = 256, PAGE = 512
type Meta = Omit<State, 'cards' | 'events'> & { format: 2; pages: number; order?: never }
/** What has changed since the last save. */
export interface Changes { cards: Map<ID, Card | null>; events: LogEvent[]; /** History was replaced, not just added to. */ rewrite: boolean; meta: boolean }
export const nothing = (): Changes => ({ cards: new Map(), events: [], rewrite: false, meta: false })

let dbp: Promise<IDBDatabase | null> | null = null
function open(): Promise<IDBDatabase | null> {
  return dbp ??= new Promise(res => {
    try {
      const r = indexedDB.open(DB, 1)
      r.onupgradeneeded = () => r.result.createObjectStore(STORE)
      r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); dbp = null }; res(r.result) }
      r.onerror = r.onblocked = () => res(null)
    } catch { res(null) }
  })
}
const ask = <T,>(q: IDBRequest<T>) => new Promise<T>((res, rej) => { q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error) })
const finish = (tx: IDBTransaction) => new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = tx.onabort = () => rej(tx.error) })

/** Pure: which drawer a card belongs in. Never change this: it's how they're found again. */
export function drawerOf(id: ID) { let h = 2166136261; for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619); return (h >>> 0) % DRAWERS }
const drawer = (n: number) => `cards:${String(n).padStart(3, '0')}`, page = (n: number) => `events:${String(n).padStart(6, '0')}`
const range = (p: string) => IDBKeyRange.bound(p, p + '￿')
const metaOf = (s: State, pages: number): Meta => { const { cards: _c, events: _e, ...rest } = s; return { ...rest, format: 2, pages } }

function writeAll(store: IDBObjectStore, s: State) {
  store.delete(range('cards:')); store.delete(range('events:'))
  const by = new Map<number, Record<ID, Card>>()
  for (const c of s.cards) { const n = drawerOf(c.id); let d = by.get(n); if (!d) by.set(n, d = {}); d[c.id] = c }
  for (const [n, d] of by) store.put(d, drawer(n))
  let pages = 0; for (let i = 0; i < s.events.length; i += PAGE) store.put(s.events.slice(i, i + PAGE), page(pages++))
  store.put(metaOf(s, pages), META)
}

export async function load(): Promise<State | null> {
  const db = await open()
  if (db) {
    try {
      const st = db.transaction(STORE).objectStore(STORE), meta = await ask(st.get(META)) as Meta | undefined
      if (meta?.format === 2) {
        const [drawers, pages] = await Promise.all([ask(st.getAll(range('cards:'))), ask(st.getAll(range('events:')))]) as [Record<ID, Card>[], LogEvent[][]]
        const { format: _f, pages: _p, ...rest } = meta
        // Drawers mix things up; made-first-comes-first gives a steady order back.
        return { ...rest, cards: drawers.flatMap(d => Object.values(d)).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)), events: pages.flat() } as State
      }
      const old = await ask(db.transaction(STORE).objectStore(STORE).get(OLD)) as State | undefined
      if (old) { const tx = db.transaction(STORE, 'readwrite'), s = { ...old, sprints: old.sprints ?? [], rooms: old.rooms ?? [] }; writeAll(tx.objectStore(STORE), s); await finish(tx); return old }
    } catch { /* fall through */ }
  }
  try { const s = localStorage.getItem(LS); return s ? JSON.parse(s) : null } catch { return null }
}

/** Save what changed. `state` is only used whole if this device can't keep things in pieces. */
export async function save(state: State, ch: Changes): Promise<boolean> {
  const db = await open()
  if (db) {
    try {
      const tx = db.transaction(STORE, 'readwrite'), st = tx.objectStore(STORE), done = finish(tx)
      const meta = await ask(st.get(META)) as Meta | undefined
      if (meta?.format !== 2) { writeAll(st, state); await done; return true }
      const by = new Map<number, [ID, Card | null][]>()
      for (const e of ch.cards) { const n = drawerOf(e[0]), l = by.get(n); if (l) l.push(e); else by.set(n, [e]) }
      for (const [n, l] of by) { const q = st.get(drawer(n)); q.onsuccess = () => { const d = (q.result ?? {}) as Record<ID, Card>; for (const [id, c] of l) if (c) d[id] = c; else delete d[id]; st.put(d, drawer(n)) } }
      let pages = meta.pages
      if (ch.rewrite) { st.delete(range('events:')); pages = 0; for (let i = 0; i < state.events.length; i += PAGE) st.put(state.events.slice(i, i + PAGE), page(pages++)) }
      else if (ch.events.length) {
        const last = pages ? (await ask(st.get(page(pages - 1))) as LogEvent[] | undefined) ?? [] : [], had = new Set(last.map(e => e.id)), all = [...last, ...ch.events.filter(e => !had.has(e.id))]
        if (pages) pages--
        for (let i = 0; i < all.length; i += PAGE) st.put(all.slice(i, i + PAGE), page(pages++))
      }
      if (ch.meta || pages !== meta.pages) st.put(ch.meta ? metaOf(state, pages) : { ...meta, pages }, META)
      await done
      return true
    } catch { /* fall through */ }
  }
  try { localStorage.setItem(LS, JSON.stringify(state)); return true } catch { return false }
}

/** Small binary blobs (saved copies of shared-space documents) beside the main state. */
export async function kvGet(key: string): Promise<Uint8Array | null> {
  const db = await open()
  if (!db) return null
  try { return (await ask(db.transaction(STORE).objectStore(STORE).get(key)) as Uint8Array) ?? null } catch { return null }
}
export async function kvSet(key: string, v: unknown): Promise<void> {
  const db = await open()
  if (!db) return
  try { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).put(v, key); await finish(tx) } catch { /* storage full or blocked: the server still has it */ }
}
export async function kvDel(key: string): Promise<void> {
  const db = await open()
  if (!db) return
  try { const tx = db.transaction(STORE, 'readwrite'); tx.objectStore(STORE).delete(key); await finish(tx) } catch { /* it'll be ignored */ }
}
/** Everything kept under names that start the same way, in order. */
export async function kvAll<T>(prefix: string): Promise<[string, T][]> {
  const db = await open()
  if (!db) return []
  try { const st = db.transaction(STORE).objectStore(STORE), r = range(prefix), [k, v] = await Promise.all([ask(st.getAllKeys(r)), ask(st.getAll(r))]); return k.map((x, i) => [String(x), v[i] as T]) } catch { return [] }
}
