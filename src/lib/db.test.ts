import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Card, LogEvent, State } from './types'

const card = (id: string, p: Partial<Card> = {}): Card => ({ id, spaceId: null, columnId: null, title: id, notes: '', due: null, time: null, labels: [], checklist: [], order: 0, createdAt: Number(id.slice(1)), updatedAt: 1, doneAt: null, archivedAt: null, ...p })
const ev = (i: number): LogEvent => ({ id: 'e' + i, at: i, kind: 'create', cardId: null, text: '' })
const raw = (f: (s: IDBObjectStore) => IDBRequest | void) => new Promise<unknown>(r => { const q = indexedDB.open('desk', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => { const t = q.result.transaction('kv', 'readwrite'), x = f(t.objectStore('kv')); t.oncomplete = () => { r(x?.result); q.result.close() } } })
const base = async (): Promise<State> => { const { emptyState } = await import('./store'); return { ...emptyState(), cards: Array.from({ length: 900 }, (_, i) => card('k' + i)), events: Array.from({ length: 1300 }, (_, i) => ev(i)) } }

describe('keeping things on this device', () => {
  beforeEach(async () => { vi.resetModules(); await new Promise(r => { const q = indexedDB.deleteDatabase('desk'); q.onsuccess = q.onerror = q.onblocked = r }) })
  it('moves an older version’s single record over, and leaves it as a safety copy', async () => {
    const s = await base(); await raw(st => { st.put(s, 'state') })
    const db = await import('./db'); expect(await db.load()).toEqual(s)
    vi.resetModules(); const again = await (await import('./db')).load()
    expect(again).toEqual(s); expect(await raw(st => st.get('state'))).toEqual(s)
  })
  it('writes one small drawer for one changed card, and adds history without rewriting it', async () => {
    const s = await base(), db = await import('./db'); await db.save(s, db.nothing())
    const puts: string[] = [], put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (v: unknown, k?: IDBValidKey) { puts.push(String(k)); return put.call(this, v, k) }
    const c = card('k5', { title: 'changed' }), n = { ...s, cards: s.cards.map(x => (x.id === 'k5' ? c : x)).filter(x => x.id !== 'k9').concat(card('k2000')), events: [...s.events, ev(5000)] }
    await db.save(n, { cards: new Map([['k5', c], ['k9', null], ['k2000', card('k2000')]]), events: [ev(5000)], rewrite: false, meta: false })
    IDBObjectStore.prototype.put = put
    expect(puts.filter(k => k.startsWith('cards:')).length).toBeLessThanOrEqual(3); expect(puts.filter(k => k.startsWith('events:'))).toEqual(['events:000002'])
    vi.resetModules(); expect(await (await import('./db')).load()).toEqual(n)
  })
  it('two tabs changing different cards at once both keep their change', async () => {
    const s = await base(), db = await import('./db'); await db.save(s, db.nothing())
    const same = s.cards.filter(x => db.drawerOf(x.id) === db.drawerOf('k1')).slice(0, 2).map(x => ({ ...x, title: 'mine ' + x.id }))
    await Promise.all(same.map(c => db.save(s, { cards: new Map([[c.id, c]]), events: [], rewrite: false, meta: false })))
    vi.resetModules(); const got = (await (await import('./db')).load())!; expect(same.map(c => got.cards.find(x => x.id === c.id)?.title)).toEqual(same.map(c => c.title))
  })
})
