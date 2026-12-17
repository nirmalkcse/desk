import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { makers } from './db.test'
import { serve } from './testing'
import { app } from './api'
import { changesFor, incoming, joined } from '../src/lib/sync'
import { applyPatch, deltaOf, emptyState } from '../src/lib/store'
import type { Change, Kind } from '../src/lib/rows'
import type { Card, State } from '../src/lib/types'

const card = (id: string, sp: string, p: Partial<Card> = {}): Card => ({ id, spaceId: sp, columnId: 'c1', title: id, notes: '', due: null, time: null, labels: [], checklist: [], order: 0, createdAt: 1, updatedAt: 1, doneAt: null, archivedAt: null, ...p })
const full = (c: Card): Change => ({ k: 'cards', id: c.id, set: { ...c } })

describe.each(makers)('shared spaces, on %s', (_n, make) => {
  let s: Awaited<ReturnType<typeof serve>>, ada: any, ben: any, eve: any; const SP = 'fuzz-space'
  beforeAll(async () => { s = await serve(await make()); [ada, ben, eve] = [await s.join('Ada'), await s.join('Ben'), await s.join('Eve')]; await s.call('POST', 'spaces', { id: SP, name: 'Fuzz' }, ada.token); const i = await s.call('POST', `spaces/${SP}/invites`, { role: 'editor' }, ada.token); await s.call('POST', 'invites/accept', { token: i.body.token }, ben.token) }, 60000)
  afterAll(() => s.close())
  const open = async (token: string, seq = 0, space = SP) => { const c = await s.connect(token); await c.until(m => m.t === 'hi'); c.say({ t: 'open', space, seq }); return c }

  it('a stranger can’t open it, push to it, or learn anything', async () => {
    const e = await open(eve.token); expect(await e.until(m => m.t === 'gone')).toEqual({ t: 'gone', space: SP }); e.say({ t: 'push', space: SP, op: 'x', changes: [full(card('evil', SP))] }); expect((await e.until(m => m.t === 'no')).why).toBe('not-open')
    expect(await app.db.get("SELECT 1 AS x FROM space_rows WHERE id = 'evil'")).toBeUndefined(); const bad = await s.connect('made-up'); await new Promise(r => bad.ws.on('close', r)); expect(bad.got).toEqual([]); e.ws.close()
  })
  it('changes arrive, in order, once, and only the allowed parts', async () => {
    const a = await open(ada.token), b = await open(ben.token); await a.until(m => m.ready); await b.until(m => m.ready)
    a.say({ t: 'push', space: SP, op: 'one', changes: [full(card('k1', SP, { title: 'Hello' })), { k: 'cards', id: 'k2', set: { ...card('k2', 'another-space') } }, { k: 'users', id: 'x', set: { pass: 'y' } }], events: [{ id: 'e1', at: Date.now() + 9e9, kind: 'create', cardId: 'k1', text: 'x', by: eve.id }] })
    const m = await b.until(m => m.t === 'ops'); expect(m.changes.map((c: Change) => c.id)).toEqual(['k1']); expect(m.events[0].by).toBe(ada.id); expect(m.events[0].at).toBeLessThanOrEqual(Date.now())
    a.say({ t: 'push', space: SP, op: 'one', changes: [full(card('k1', SP, { title: 'Again' }))] }); expect(await a.until(m => m.t === 'ack' && m.op === 'one')).toBeTruthy()
    b.say({ t: 'push', space: SP, op: 'two', changes: [{ k: 'cards', id: 'k1', set: { title: 'Bye', hacked: 1, __proto__: { x: 1 }, due: 'not a date' } }] }); expect((await a.until(m => m.op === 'two')).changes[0].set).toEqual({ title: 'Bye' })
    const late = await open(ben.token, m.seq); expect((await late.until(m => m.t === 'rows' && m.rows.length)).rows).toMatchObject([{ id: 'k1', data: { title: 'Bye' } }]); for (const c of [a, b, late]) c.ws.close()
  })
  it('viewers are shown the truth, and losing access is felt at once', async () => {
    const b = await open(ben.token); await b.until(m => m.ready); await s.call('PATCH', `spaces/${SP}/members/${ben.id}`, { role: 'viewer' }, ada.token); expect((await b.until(m => m.t === 'role' && m.role === 'viewer'))).toBeTruthy()
    b.say({ t: 'push', space: SP, op: 'v1', changes: [{ k: 'cards', id: 'k1', set: { title: 'Nope' } }] }); const no = await b.until(m => m.t === 'no' && m.op === 'v1'); expect(no.why).toBe('view-only'); expect(no.rows[0].data.title).toBe('Bye')
    await s.call('DELETE', `spaces/${SP}/members/${ben.id}`, undefined, ada.token); expect(await b.until(m => m.t === 'gone')).toBeTruthy(); b.ws.close()
    const i = await s.call('POST', `spaces/${SP}/invites`, { role: 'editor' }, ada.token); await s.call('POST', 'invites/accept', { token: i.body.token }, ben.token)
  })
  it('a comment stays its author’s', async () => {
    const a = await open(ada.token), b = await open(ben.token); await a.until(m => m.ready); await b.until(m => m.ready)
    a.say({ t: 'push', space: SP, op: 'c1', changes: [{ k: 'comments', id: 'm1', set: { id: 'm1', card: 'k1', by: ben.id, name: 'Ben', color: 1, text: 'I said this', at: 5 } }] }); const m = await b.until(m => m.op === 'c1'); expect(m.changes[0].set).toMatchObject({ by: ada.id, name: 'Ada' })
    b.say({ t: 'push', space: SP, op: 'c2', changes: [{ k: 'comments', id: 'm1', set: { text: 'Changed' } }, { k: 'comments', id: 'm1', gone: true }] }); expect((await a.until(m => m.op === 'c2')).changes).toEqual([]); a.ws.close(); b.ws.close()
  })
  it('however people edit, offline and on, everyone ends up with the same board', async () => {
    let seed = Number(process.env.SEED ?? 11); const r = (n: number) => { seed = (seed * 16807) % 2147483647; return seed % n }, P = 'fuzz-two'; await s.call('POST', 'spaces', { id: P, name: 'x' }, ada.token)
    /** A person: the real rules for sending and receiving, with the network made slow and lossy. */
    class Me {
      state: State = { ...emptyState(), spaces: [{ id: P, name: 'x', color: 1, order: 0, createdAt: 1, archivedAt: null, shared: true }] }; out: { op: string; changes: Change[] }[] = []; c: any = null; seq = 0; at = 0; n = 0
      constructor(public who: string) {}
      mine = (k: Kind, id: string) => { const f = new Set<string>(); for (const o of this.out) for (const c of o.changes) if (c.k === k && c.id === id) { if (c.gone) return 'all' as const; Object.keys(c.set!).forEach(x => f.add(x)) } return f.size ? f : null }
      edit(cards: Card[]) { const next = { ...this.state, cards }, ch = changesFor(P, deltaOf(this.state, next)); this.state = next; if (!ch.length) return; const o = { op: `${this.who}-${++this.n}`, changes: ch }; this.out.push(o); this.c?.say({ t: 'push', space: P, ...o }) }
      take(rows: any[], ch: Change[]) { const d = incoming(this.state, P, rows, ch, this.mine); this.state = applyPatch(this.state, { cards: Object.fromEntries((d.cards ?? []).map(([a, b]) => [(a ?? b)!.id, b])) }) }
      async on(token: string) { this.c = await s.connect(token); this.at = 0; await this.c.until((m: any) => m.t === 'hi'); this.c.say({ t: 'open', space: P, seq: this.seq }); await this.c.until((m: any) => m.ready); this.read(); for (const o of this.out) this.c.say({ t: 'push', space: P, ...o }) }
      off() { this.read(); this.c?.ws.terminate(); this.c = null }
      read() { if (!this.c) return; for (; this.at < this.c.got.length; this.at++) { const m = this.c.got[this.at]; if (m.t === 'rows') { this.take(m.rows, []); if (m.seq != null) this.seq = m.seq } else if (m.t === 'ops') { this.out = this.out.filter(o => o.op !== m.op); this.take([], m.changes); this.seq = m.seq } else if (m.t === 'ack') { this.out = this.out.filter(o => o.op !== m.op); this.take(m.rows, []) } } }
    }
    const people = [new Me('a'), new Me('b'), new Me('c')]; for (const p of people) await p.on(ada.token)
    for (let n = 0; n < 350; n++) {
      const p = people[r(3)], l = p.state.cards, i = r(l.length || 1), act = r(12)
      if (act < 3 || !l.length) p.edit([...l, card(`${p.who}${n}`, P, { title: 't' + n })]); else if (act === 3) p.edit(l.filter((_, j) => j !== i)); else if (act < 10) p.edit(l.map((c, j) => (j === i ? { ...c, ...[{ title: 'e' + n }, { order: r(99) }, { due: `2026-12-${10 + r(19)}` }, { labels: [r(8)] }, { doneAt: r(2) ? n : null }][r(5)] } : c)))
      else if (act === 10) { if (p.c) p.off(); else await p.on(ada.token) } else p.read()
      if (n % 9 === 0) await new Promise(r => setTimeout(r, 4))
    }
    for (const p of people) if (!p.c) await p.on(ada.token)
    for (let i = 0; i < 80 && (i < 8 || people.some(p => p.out.length)); i++) { await new Promise(r => setTimeout(r, 25)); people.forEach(p => p.read()) }
    const sorted = (x: State) => [...x.cards].sort((a, b) => (a.id < b.id ? -1 : 1)).map(c => JSON.stringify(Object.fromEntries(Object.entries(c).filter(([, v]) => v !== null).sort())))
    const truth = (await app.db.all("SELECT data FROM space_rows WHERE space_id = ? AND kind = 'cards' AND gone = 0 ORDER BY id", P)).map(x => JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(x.data)).filter(([, v]) => v !== null).sort())))
    expect(truth.length).toBeGreaterThan(15); for (const p of people) { expect(p.out).toEqual([]); expect(sorted(p.state).sort()).toEqual([...truth].sort()) } people.forEach(p => p.off())
  }, 60000)
}, 90000)
it('joins two changes to one thing', () => { expect(joined({ k: 'cards', id: 'a', set: { title: 'x', due: null } }, { k: 'cards', id: 'a', set: { title: 'y' } }).set).toEqual({ title: 'y', due: null }) })
