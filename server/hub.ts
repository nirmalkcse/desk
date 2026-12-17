/*
 * The live part of shared spaces. One connection per browser carries every space that person has open.
 *
 * A change is a few fields of one thing. The server checks the sender may make it, keeps only what's
 * allowed, merges it field by field in the order it arrived, gives it the space's next number, saves
 * it, and only then tells everyone. Someone who's been away says the last number they saw and gets
 * just what has changed since. Sending the same change twice (a lost answer, a retry) does nothing.
 *
 * With several servers on one Postgres, each tells the others "this space moved on", and they read
 * what's new from the database.
 */
import type http from 'node:http'
import crypto from 'node:crypto'
import { WebSocketServer, type WebSocket } from 'ws'
import * as Y from 'yjs'
import { clean, EVENTS, mayComment, put, type Change, type Kind, type Row, type SentEvent } from '../src/lib/rows'
import { app, type User } from './api'
import { log } from './http'
import { live, sha, userFor } from './auth'
import { roleIn, settingsOf, type Role } from './access'
import { hasDoc, readDoc } from './live'
import { changed } from './spaces'

const PAGE = 1500, FIRST_EVENTS = 3000, MAX_CHANGES = 2000
export interface Who { sid: string; id: string; name: string; color: number; card: string | null; call: boolean }
interface Seat { role: Role; who: Who }
interface Conn { ws: WebSocket; sid: string; user: User; session: string; seats: Map<string, Seat>; budget: number; at: number }
interface Space { id: string; /** People here through other servers, and which server. */ far: Map<string, { who: Who; on: string }>; conns: Set<Conn>; sent: number; line: Promise<unknown>; moved: Map<string, Who | null>; t?: NodeJS.Timeout }
const spaces = new Map<string, Space>(), conns = new Set<Conn>(), ME = crypto.randomUUID()
/** Called after changes are saved, for notifications, webhooks and rules. */
export const after: ((space: string, by: User | null, changes: Applied[], events: SentEvent[], op: string) => void)[] = []
export interface Applied extends Change { was: Record<string, unknown> | null; now: Record<string, unknown> | null }

const say = (c: Conn, m: object) => { if (c.ws.readyState === 1) c.ws.send(JSON.stringify(m)) }
const inLine = <T,>(s: Space, f: () => Promise<T>): Promise<T> => { const p = s.line.then(f, f); s.line = p.catch(() => {}); return p }
const spaceOf = (id: string) => { let s = spaces.get(id); if (!s) spaces.set(id, s = { id, far: new Map(), conns: new Set(), sent: 0, line: Promise.resolve(), moved: new Map() }); return s }

// ---------- saving ----------

const rowOf = (r: any): Row => ({ k: r.kind, id: r.id, data: r.gone ? null : JSON.parse(r.data) })
const eventOf = (r: any): SentEvent => ({ id: r.id, at: r.at, kind: r.kind, cardId: r.card_id, text: r.text, ...(r.by_id ? { by: r.by_id } : {}) })

/** Apply changes to a space as someone (or as Desk itself, with `by` null). Everything or nothing. */
export async function apply(space: string, by: User | null, op: string, raw: unknown[], events: unknown[] = [], trusted = false, role: Role = 'editor'): Promise<{ seq: number; changes: Applied[]; events: SentEvent[] } | null> {
  const wanted = (raw as unknown[]).slice(0, MAX_CHANGES).map(c => clean(c, space)).filter((c): c is Change => !!c), now = Date.now()
  return app.db.tx(async q => {
    if (op && !await q.run('INSERT INTO space_ops (space_id, id, at) VALUES (?, ?, ?) ON CONFLICT (space_id, id) DO NOTHING', space, op, now)) return null // had this one already
    const at = await q.get<{ seq: number }>('UPDATE spaces SET seq = seq + 1 WHERE id = ? RETURNING seq', space)
    if (!at) return null
    const done: Applied[] = []
    const hold = wanted.some(c => c.gone) && !!settingsOf((await q.get('SELECT o.settings FROM spaces s JOIN orgs o ON o.id = s.org_id WHERE s.id = ?', space))?.settings).hold
    for (const c of wanted) {
      const row = await q.get('SELECT gone, data FROM space_rows WHERE space_id = ? AND kind = ? AND id = ?', space, c.k, c.id), was = row && !row.gone ? JSON.parse(row.data) as Record<string, unknown> : null
      if (c.k === 'comments' && !trusted) {
        // What someone said stays theirs: signed by the server, changed or removed only by them.
        if (was && was.by !== by?.id) continue
        if (!c.gone && !was) c.set = { id: c.id, card: c.set?.card ?? '', text: c.set?.text ?? '', by: by?.id ?? '', name: by?.name ?? 'Desk', color: by?.color ?? 5, at: now }
        else if (!c.gone) { if (typeof c.set?.text !== 'string') continue; c.set = { text: c.set.text, edited: now } }
        if (!c.gone && !String(c.set?.text ?? was?.text ?? '').trim()) continue
      }
      // Nobody can say yes, or answer, for someone else.
      if (by && !trusted && c.set) {
        const ap = c.set.approval as { ask: string[]; ok: string[]; no?: { by: string } | null } | null | undefined, had = was?.approval as typeof ap; if (ap) c.set.approval = { ...ap, ok: ap.ok.filter(x => (x === by.id && [...ap.ask, ...(had?.ask ?? [])].includes(x)) || had?.ok.includes(x)), no: ap.no && ap.no.by !== by.id && JSON.stringify(ap.no) !== JSON.stringify(had?.no) ? had?.no ?? null : ap.no ?? null }
        if (role === 'commenter' && 'approval' in c.set) { // their own yes or no, on something already asked of them; nothing else about it
          const now = c.set.approval as typeof ap, mine = !!now && !!had?.ask.includes(by.id); if (!mine) delete c.set.approval; else c.set.approval = { ...had, ok: now!.ok.includes(by.id) ? [...new Set([...had!.ok, by.id])] : had!.ok.filter(x => x !== by.id), no: now!.no?.by === by.id ? now!.no : had!.no?.by === by.id ? null : had!.no ?? null }
        }
        for (const f of Object.keys(c.set)) if (f.startsWith('d:said/') && !f.endsWith(`:${by.id}`) && c.set[f] !== null) delete c.set[f]
        if (!Object.keys(c.set).length) continue
      }
      if (c.gone && was && hold) await q.run('INSERT INTO held (space_id, kind, id, at, data) VALUES (?, ?, ?, ?, ?)', space, c.k, c.id, now, JSON.stringify(was))
      if (c.gone) { if (!was) continue; await q.run("UPDATE space_rows SET gone = 1, data = '{}', seq = ? WHERE space_id = ? AND kind = ? AND id = ?", at.seq, space, c.k, c.id); done.push({ ...c, was, now: null }); continue }
      // Editing something that's just been deleted doesn't bring half of it back. Putting all of it back (undo) does.
      // Whoever was editing is told it's gone, so it doesn't linger on their screen.
      if (!was && c.k !== 'space' && c.k !== 'comments' && !(c.set && 'id' in c.set)) { done.push({ k: c.k, id: c.id, gone: true, was: null, now: null }); continue }
      // A document's live room goes by its id alone, so an id used in one space can't be used in another.
      if (c.k === 'things' && !was && await q.get("SELECT 1 AS x FROM space_rows WHERE id = ? AND kind = 'things' AND space_id <> ? LIMIT 1", c.id, space)) continue
      if (c.k === 'cards' && c.set) {
        // Every card has a number, given once. One that's put back keeps the one it had.
        const n = c.set.n; delete c.set.n
        if (!was) { if (row && Number.isInteger(n) && (n as number) > 0 && (n as number) <= ((await q.get('SELECT next_n FROM spaces WHERE id = ?', space))?.next_n ?? 0)) c.set.n = n; else c.set.n = (await q.get<{ next_n: number }>('UPDATE spaces SET next_n = next_n + 1 WHERE id = ? RETURNING next_n', space))!.next_n }
        if (!Object.keys(c.set).length) continue
      }
      if (c.k === 'space' && !was?.key && !c.set?.key) c.set = { ...c.set, key: keyFrom(String(c.set?.name ?? was?.name ?? '')) }
      const next = put(was, c.set!)
      if (c.k === 'things' && JSON.stringify(next.data ?? null).length > 300_000) continue
      await q.run('INSERT INTO space_rows (space_id, kind, id, seq, gone, data) VALUES (?, ?, ?, ?, 0, ?) ON CONFLICT (space_id, kind, id) DO UPDATE SET seq = excluded.seq, gone = 0, data = excluded.data', space, c.k, c.id, at.seq, JSON.stringify(next))
      if (c.k === 'space' && typeof c.set?.name === 'string') await q.run('UPDATE spaces SET name = ? WHERE id = ?', c.set.name, space)
      done.push({ ...c, was, now: next })
    }
    const ev: SentEvent[] = []
    for (const e of (events as SentEvent[]).slice(0, MAX_CHANGES)) {
      if (!e || typeof e.id !== 'string' || e.id.length > 80 || !EVENTS.has(e.kind)) continue
      // Who did it is who sent it. When it happened can be earlier (offline), never later.
      const x: SentEvent = { id: e.id, at: Math.min(now, Number(e.at) || now), kind: e.kind, cardId: typeof e.cardId === 'string' ? e.cardId.slice(0, 80) : null, text: String(e.text ?? '').slice(0, 300), ...((trusted ? e.by : by?.id) ? { by: trusted ? e.by : by!.id } : {}) }
      if (await q.run('INSERT INTO space_events (space_id, id, seq, at, kind, card_id, text, by_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (space_id, id) DO NOTHING', space, x.id, at.seq, x.at, x.kind, x.cardId, x.text, x.by ?? null)) ev.push(x)
    }
    return { seq: at.seq, changes: done, events: ev }
  })
}
/** Pure: a short key from a name: initials if there are several words, else the first letters. */
export function keyFrom(name: string): string { const w = name.normalize('NFKD').toUpperCase().replace(/[^A-Z0-9\s]/g, '').split(/\s+/).filter(x => /^[A-Z]/.test(x)); return (w.length > 1 ? w.map(x => x[0]).join('').slice(0, 4) : (w[0] ?? '').slice(0, 3)) || 'DESK' }
/** Spaces from before cards had numbers: number what's there, oldest first. Once. */
async function numberOld() {
  for (const s of await app.db.all("SELECT s.id, s.name FROM spaces s WHERE s.next_n = 0 AND EXISTS (SELECT 1 FROM space_rows r WHERE r.space_id = s.id AND r.kind = 'cards')")) await app.db.tx(async q => {
    const at = await q.get<{ seq: number; next_n: number }>('UPDATE spaces SET seq = seq + 1 WHERE id = ? RETURNING seq, next_n', s.id); if (!at || at.next_n) return
    const cards = (await q.all("SELECT id, data FROM space_rows WHERE space_id = ? AND kind = 'cards' AND gone = 0", s.id)).map(r => ({ id: r.id, d: JSON.parse(r.data) })).sort((a, b) => a.d.createdAt - b.d.createdAt || (a.id < b.id ? -1 : 1)); let n = 0
    for (const c of cards) await q.run("UPDATE space_rows SET data = ?, seq = ? WHERE space_id = ? AND kind = 'cards' AND id = ?", JSON.stringify({ ...c.d, n: ++n }), at.seq, s.id, c.id)
    const meta = await q.get("SELECT data FROM space_rows WHERE space_id = ? AND kind = 'space'", s.id); if (meta) await q.run("UPDATE space_rows SET data = ?, seq = ? WHERE space_id = ? AND kind = 'space'", JSON.stringify({ key: keyFrom(s.name), ...JSON.parse(meta.data) }), at.seq, s.id)
    await q.run('UPDATE spaces SET next_n = ? WHERE id = ?', n, s.id)
  })
}
/** Apply, then tell everyone here and on the other servers. What every part of the server that changes a card should call. */
export async function change(space: string, by: User | null, op: string, raw: unknown[], events: unknown[] = [], role: Role = 'editor') {
  const s = spaceOf(space)
  return inLine(s, async () => {
    const r = await apply(space, by, op, raw, events, false, role)
    if (!r) return null
    let told = true
    if (s.conns.size) {
      if (r.seq === s.sent + 1) { s.sent = r.seq; const m = { t: 'ops', space, seq: r.seq, op, by: by?.id ?? null, changes: r.changes.map(({ k, id, set, gone }) => ({ k, id, ...(gone ? { gone } : { set }) })), events: r.events }; s.conns.forEach(c => say(c, m)) }
      else { told = false; await catchUp(s) } // another server got in between: send everything since, in order
    } else forget(s)
    void app.db.tell('space', JSON.stringify([ME, space]))
    const real = r.changes.filter(c => c.was || c.now)
    for (const f of after) try { f(space, by, real, r.events, op) } catch (e) { log('after', (e as Error).message) }
    return { ...r, told }
  })
}
const forget = (s: Space) => { if (!s.conns.size && spaces.get(s.id) === s) { clearTimeout(s.t); spaces.delete(s.id) } }
async function catchUp(s: Space) {
  // The number first, then what's up to it: something saved in between is for next time, not missed.
  const top = (await app.db.get<{ seq: number }>('SELECT seq FROM spaces WHERE id = ?', s.id))?.seq ?? s.sent
  const rows = await app.db.all('SELECT kind, id, gone, data, seq FROM space_rows WHERE space_id = ? AND seq > ? AND seq <= ? ORDER BY seq LIMIT 5000', s.id, s.sent, top), ev = await app.db.all('SELECT * FROM space_events WHERE space_id = ? AND seq > ? AND seq <= ? ORDER BY seq LIMIT 5000', s.id, s.sent, top)
  s.sent = rows.length < 5000 && ev.length < 5000 ? top : Math.max(s.sent, Math.min(rows.at(-1)?.seq ?? top, ev.at(-1)?.seq ?? top) - 1)
  if (rows.length || ev.length) s.conns.forEach(c => say(c, { t: 'rows', space: s.id, seq: s.sent, rows: rows.map(rowOf), events: ev.map(eventOf), live: true }))
}

// ---------- spaces from before: one Yjs document each ----------

/** Move an old shared space into rows, once. The old file is left exactly where it is. */
async function bringOver(space: string) {
  if (!await hasDoc(`space-${space}`) || await app.db.get('SELECT 1 AS x FROM space_rows WHERE space_id = ? LIMIT 1', space)) return
  const doc = await readDoc(`space-${space}`), raw: Change[] = [], rows = (k: string) => [...doc.getMap<Y.Map<unknown>>(k).values()].map(m => (m instanceof Y.Map ? m.toJSON() : m) as Record<string, unknown>)
  const meta = doc.getMap('space').toJSON(); if (Object.keys(meta).length) raw.push({ k: 'space', id: space, set: meta })
  for (const k of ['columns', 'sprints', 'cards', 'comments'] as Kind[]) for (const r of rows(k)) if (r?.id) raw.push({ k, id: String(r.id), set: r })
  const events = doc.getArray<SentEvent>('events').toArray()
  for (let i = 0; i < Math.max(raw.length, events.length); i += MAX_CHANGES) await apply(space, null, `over-${i}`, raw.slice(i, i + MAX_CHANGES), events.slice(i, i + MAX_CHANGES), true)
  log('moved a shared space into the database', space, `${raw.length} things, ${events.length} events`); doc.destroy()
}

// ---------- people connecting ----------

async function openSpace(c: Conn, id: string, from: number) {
  const role = await roleIn(id, c.user.id)
  if (!role) return say(c, { t: 'gone', space: id })
  const s = spaceOf(id)
  await inLine(s, () => bringOver(id))
  const total = (await app.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM space_rows WHERE space_id = ? AND seq > ? AND gone = 0', id, from))?.n ?? 0
  say(c, { t: 'role', space: id, role, coming: total })
  // First what everything hangs from, then what's still open, then the rest: useful from the first moment.
  const send = (rows: any[], seq?: number, events: any[] = []) => say(c, { t: 'rows', space: id, rows: rows.map(rowOf), events: events.map(eventOf), ...(seq != null ? { seq } : {}) })
  const top = (await app.db.get<{ seq: number }>('SELECT seq FROM spaces WHERE id = ?', id))?.seq ?? 0
  if (from === 0) {
    send(await app.db.all("SELECT kind, id, gone, data FROM space_rows WHERE space_id = ? AND kind IN ('space', 'columns', 'sprints', 'things') AND gone = 0", id))
    for (let last = ''; ;) { const rows = await app.db.all("SELECT kind, id, gone, data FROM space_rows WHERE space_id = ? AND kind IN ('cards', 'comments') AND gone = 0 AND kind || id > ? ORDER BY kind || id LIMIT ?", id, last, PAGE); if (rows.length) send(rows); if (rows.length < PAGE) break; last = rows.at(-1)!.kind + rows.at(-1)!.id; await room(c) }
    send([], undefined, (await app.db.all('SELECT * FROM space_events WHERE space_id = ? ORDER BY at DESC LIMIT ?', id, FIRST_EVENTS)).reverse())
  } else {
    for (let at = from; ;) { const rows = await app.db.all('SELECT kind, id, gone, data, seq FROM space_rows WHERE space_id = ? AND seq > ? AND seq <= ? ORDER BY seq, kind, id LIMIT ?', id, at, top, PAGE); if (!rows.length) break; const end = rows.at(-1)!.seq, more = rows.length === PAGE ? await app.db.all('SELECT kind, id, gone, data, seq FROM space_rows WHERE space_id = ? AND seq = ?', id, end) : []; send([...rows, ...more]); at = end; await room(c) }
    const ev = await app.db.all('SELECT * FROM space_events WHERE space_id = ? AND seq > ? AND seq <= ? ORDER BY seq DESC LIMIT ?', id, from, top, FIRST_EVENTS); if (ev.length) send([], undefined, ev.reverse())
  }
  // Last, in line with everyone's changes so nothing slips between: what moved meanwhile, and take a seat.
  await inLine(s, async () => {
    if (c.ws.readyState !== 1) return forget(s)
    if (s.conns.size) await catchUp(s); else s.sent = (await app.db.get<{ seq: number }>('SELECT seq FROM spaces WHERE id = ?', id))?.seq ?? 0
    const rows = await app.db.all('SELECT kind, id, gone, data FROM space_rows WHERE space_id = ? AND seq > ? AND seq <= ? ORDER BY seq', id, top, s.sent), ev = await app.db.all('SELECT * FROM space_events WHERE space_id = ? AND seq > ? AND seq <= ? ORDER BY seq', id, top, s.sent)
    const who: Who = { sid: c.sid, id: c.user.id, name: c.user.name, color: c.user.color, card: null, call: false }
    c.seats.set(id, { role, who }); s.conns.add(c); spaces.set(id, s)
    say(c, { t: 'rows', space: id, rows: rows.map(rowOf), events: ev.map(eventOf), seq: s.sent, ready: true })
    say(c, { t: 'who', space: id, all: [...[...s.conns].filter(x => x !== c).map(x => x.seats.get(id)!.who), ...[...s.far.values()].map(x => x.who)] }); moved(s, who); if (several() && s.conns.size === 1) tell('who', [ME, id, 'ask'])
  })
}
/** Don't pour faster than they can drink. */
const room = (c: Conn) => new Promise<void>(r => { const look = () => (c.ws.readyState !== 1 || c.ws.bufferedAmount < 4_000_000 ? r() : setTimeout(look, 20)); look() })

/** Who's here, gathered for a moment so a crowd arriving is one message, not hundreds. */
function moved(s: Space, w: Who | null, sid = w!.sid) {
  s.moved.set(sid, w)
  s.t ??= setTimeout(() => { s.t = undefined; const set = [...s.moved.values()].filter(Boolean), gone = [...s.moved].filter(([, x]) => !x).map(([k]) => k); s.moved.clear(); s.conns.forEach(c => say(c, { t: 'who', space: s.id, set, gone })); if (several()) tell('who', [ME, s.id, 'now', set.filter(w => !s.far.has(w!.sid)), gone]) }, 80)
}
function stand(c: Conn, id: string) { if (!c.seats.delete(id)) return; const s = spaces.get(id); if (!s) return; s.conns.delete(c); if (s.conns.size) moved(s, null, c.sid); else if (several()) tell('who', [ME, id, 'now', [], [c.sid]]); if (!s.conns.size) void inLine(s, async () => forget(s)) }

/** How these things stand right now. */
async function truth(space: string, changes: Change[]): Promise<Row[]> { const rows: Row[] = []; for (const x of changes.slice(0, 400)) { const r = await app.db.get('SELECT kind, id, gone, data FROM space_rows WHERE space_id = ? AND kind = ? AND id = ?', space, String(x?.k), String(x?.id)); rows.push(r ? rowOf(r) : { k: x?.k, id: String(x?.id), data: null }) } return rows }

async function hear(c: Conn, m: any) {
  if (m.t === 'open' && typeof m.space === 'string' && !c.seats.has(m.space)) return openSpace(c, m.space, Math.max(0, Math.floor(Number(m.seq) || 0)))
  if (m.t === 'close') return stand(c, String(m.space))
  const seat = c.seats.get(String(m.space)); if (!seat) return say(c, { t: 'no', space: m.space, op: m.op, why: 'not-open' })
  if (m.t === 'here') {
    const card = typeof m.card === 'string' ? m.card.slice(0, 80) : null, call = !!m.call
    if (card !== seat.who.card || call !== seat.who.call) { seat.who = { ...seat.who, card, call }; moved(spaces.get(m.space)!, seat.who) }
  } else if (m.t === 'push') {
    if (typeof m.op !== 'string' || !m.op || m.op.length > 64 || !Array.isArray(m.changes)) return say(c, { t: 'no', space: m.space, op: m.op, why: 'bad' })
    // Asked of the database each time, so a role taken away a moment ago is already gone.
    const role = await roleIn(m.space, c.user.id)
    if (!role) { stand(c, m.space); return say(c, { t: 'gone', space: m.space }) }
    if (role === 'viewer' || (role === 'commenter' && !m.changes.every((x: Change) => x && typeof x === 'object' && mayComment(x, c.user.id)))) {
      // Put back what they tried to change, so they see the truth.
      return say(c, { t: 'no', space: m.space, op: m.op, why: 'view-only', rows: await truth(m.space, m.changes) })
    }
    // Plugins are code, so only an owner puts one in or changes it. Others may only let it remember things.
    if (role !== 'owner' && m.changes.some((x: Change) => x?.k === 'things' && x.set && (x.set.type === 'plugin' || Object.keys(x.set).some(f => /^d:(code|can)/.test(f)) || 'data' in x.set))) { for (const x of m.changes as Change[]) if (x?.k === 'things' && x.set && (x.set.type === 'plugin' || 'data' in x.set || 'd:code' in x.set || 'd:can' in x.set) && (x.set.type === 'plugin' || (await app.db.get('SELECT data FROM space_rows WHERE space_id = ? AND kind = ? AND id = ?', m.space, 'things', String(x.id)))?.data.includes('"type":"plugin"'))) return say(c, { t: 'no', space: m.space, op: m.op, why: 'view-only', rows: await truth(m.space, m.changes) }) }
    const r = await change(m.space, c.user, m.op, m.changes, Array.isArray(m.events) ? m.events : [], role)
    if (!r?.told) say(c, { t: 'ack', space: m.space, op: m.op, rows: await truth(m.space, m.changes) })
  }
}

const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024, perMessageDeflate: { threshold: 2048, zlibDeflateOptions: { level: 3 }, serverNoContextTakeover: true, clientNoContextTakeover: true } })
export function upgrade(req: http.IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) {
  wss.handleUpgrade(req, socket, head, ws => {
    let c: Conn | null = null, line: Promise<unknown> = Promise.resolve(), alive = true
    const late = setTimeout(() => { if (!c) ws.close(4001, 'who are you') }, 10_000), ping = setInterval(() => { if (!alive) return ws.terminate(); alive = false; ws.ping() }, 30_000)
    ws.on('pong', () => { alive = true }); ws.on('error', () => ws.terminate())
    ws.on('message', data => {
      let m: any; try { m = JSON.parse(String(data)) } catch { return ws.close(1003, 'bad message') }
      if (!m || typeof m !== 'object') return ws.close(1003, 'bad message')
      if (c) { // a steady 60 messages a second, with room for a burst
        const now = Date.now(); c.budget = Math.min(600, c.budget + (now - c.at) * 0.06); c.at = now; if (--c.budget < 0) return ws.close(4008, 'too fast') }
      line = line.then(async () => {
        if (!c) {
          const user = m.t === 'hi' ? await userFor(m.token) : null
          if (!user) return ws.close(4001, 'signed out')
          c = { ws, sid: crypto.randomBytes(6).toString('hex'), user, session: sha(m.token), seats: new Map(), budget: 600, at: Date.now() }; conns.add(c); clearTimeout(late); return say(c, { t: 'hi', sid: c.sid })
        }
        await hear(c, m)
      }).catch(e => { log('live', (e as Error).stack); if (c && m.op) say(c, { t: 'no', space: m.space, op: m.op, why: 'failed', retry: true }) })
    })
    ws.on('close', () => { clearTimeout(late); clearInterval(ping); void line.then(() => { if (!c) return; conns.delete(c); for (const id of [...c.seats.keys()]) stand(c, id) }) })
  })
}

// ---------- access changing while people are connected ----------

const recheck = async (space: string, user?: string) => {
  for (const c of [...conns]) if ((!user || c.user.id === user)) {
    const seat = c.seats.get(space), role = await roleIn(space, c.user.id)
    if (seat && !role) { stand(c, space); say(c, { t: 'gone', space }) }
    else if (seat && role && role !== seat.role) { seat.role = role; say(c, { t: 'role', space, role }) }
    else if (!seat && role) say(c, { t: 'new', space })
  }
}
const drop = (f: (c: Conn) => boolean) => { for (const c of [...conns]) if (f(c)) c.ws.close(4001, 'signed out') }
const tell = (c: string, v: unknown) => { void app.db.tell(c, JSON.stringify(v)).catch(e => log('tell', (e as Error).message)) }
/** Say something to everything a person has open, on every server. */
export const nudge = (user: string, m: object) => tell('nudge', [user, m])
/** Servers we've heard from lately. One that goes quiet has gone, and so have the people on it. */
const servers = new Map<string, number>(), several = () => app.db.kind === 'postgres'
function farMoved(space: string, from: string, set: Who[], gone: string[]) { const s = spaces.get(space); if (!s) return; for (const w of set) s.far.set(w.sid, { who: w, on: from }); for (const g of gone) s.far.delete(g); if (set.length || gone.length) s.conns.forEach(c => say(c, { t: 'who', space, set, gone })) }
function heartbeat() {
  if (!several()) return
  setInterval(() => { tell('beat', ME); const old = Date.now() - 35_000; for (const [id, at] of servers) if (at < old) { servers.delete(id); for (const s of spaces.values()) farMoved(s.id, id, [], [...s.far].filter(([, f]) => f.on === id).map(([k]) => k)) } }, 10_000).unref()
}
export async function start() {
  await numberOld(); heartbeat()
  changed.access = (space, user) => tell('access', [space, user])
  live.dropUser = id => tell('drop', ['u', id]); live.dropSession = h => tell('drop', ['s', h])
  await app.db.hear((ch, text) => {
    if (ch === 'again') { for (const s of spaces.values()) if (s.conns.size) { void inLine(s, () => catchUp(s)).catch(() => {}); tell('who', [ME, s.id, 'ask']) } return } // we lost touch with the database for a moment
    if (!['access', 'drop', 'nudge', 'space', 'who', 'beat'].includes(ch)) return
    const v = JSON.parse(text)
    if (ch === 'access') void recheck(v[0], v[1]).catch(e => log('access', (e as Error).message))
    else if (ch === 'drop') drop(c => (v[0] === 'u' ? c.user.id === v[1] : c.session === v[1]))
    else if (ch === 'nudge') conns.forEach(c => { if (c.user.id === v[0]) say(c, v[1]) })
    else if (ch === 'beat') { if (v !== ME) servers.set(v, Date.now()) }
    else if (ch === 'who' && v[0] !== ME) { servers.set(v[0], Date.now()); const s = spaces.get(v[1]); if (v[2] === 'now') farMoved(v[1], v[0], v[3], v[4]); else if (s?.conns.size) tell('who', [ME, v[1], 'now', [...s.conns].map(c => c.seats.get(v[1])!.who), []]) }
    else if (ch === 'space' && v[0] !== ME) { const s = spaces.get(v[1]); if (s?.conns.size) void inLine(s, () => catchUp(s)).catch(e => log('catch up', (e as Error).message)) }
  })
  setInterval(() => { void app.db.run('DELETE FROM space_ops WHERE at < ?', Date.now() - 30 * 86400_000).catch(() => {}) }, 3600_000).unref()
}
export const stats = () => ({ connected: conns.size, open: spaces.size })
export const goodbye = () => conns.forEach(c => c.ws.close(1012, 'restarting'))
