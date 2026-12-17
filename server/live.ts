/*
 * Live documents: one Yjs document per room or shared space, relayed to everyone in it.
 *
 * Saving: every change is added to a small log within a quarter of a second, so a crash loses next to
 * nothing however long people type without a pause. When the log gets long, or the last person leaves,
 * it's folded into one file. Reading back is file, then log; replaying something twice is harmless.
 *
 * Crowds: with a few people, changes go out at once. With many, they're gathered for a few hundredths
 * of a second and sent as one message, so the work grows with the crowd, not with its square.
 */
import crypto from 'node:crypto'
import type { WebSocket } from 'ws'
import * as Y from 'yjs'
import * as sync from 'y-protocols/sync'
import * as aw from 'y-protocols/awareness'
import * as enc from 'lib0/encoding'
import * as dec from 'lib0/decoding'
import { app } from './api'
import { keep, many, readDoc as fromKeep, replay } from './docs'
import { log } from './http'

export const ROOM_ID = /^[a-z0-9-]{6,48}$/
const MSG_SYNC = 0, MSG_AWARENESS = 1, MSG_SIGNAL = 2, MSG_KEY = 3
const MAX_SIGNAL = 64 * 1024, FOLD_AT = 512 * 1024, CROWD = 24

interface Room {
  /** Done once it's been read from where it's kept. */
  open: Promise<void>
  id: string; doc: Y.Doc; awareness: aw.Awareness; conns: Map<WebSocket, Set<number>>
  unsaved: Uint8Array[]; saveT?: NodeJS.Timeout; logged: number; busy: Promise<void>
  out: Uint8Array[]; outT?: NodeJS.Timeout; moved: Set<number>; movedT?: NodeJS.Timeout
  sent: Set<number>; sentT?: NodeJS.Timeout
}
/** Connections that may only read (viewers of a shared space). */
export const readOnly = new WeakSet<WebSocket>()
const rooms = new Map<string, Room>()
/** Called a little after a document settles down, with what's in it. */
export const settled: ((id: string, doc: Y.Doc) => void)[] = []
/** A pass each connection is given, to prove it was let into the room when it asks to join a big call. Any of our servers can check it. */
export const pass = { secret: crypto.randomBytes(32).toString('hex') }
export const passFor = (room: string, until: number) => `${until}.${crypto.createHmac('sha256', pass.secret).update(`${room}.${until}`).digest('base64url')}`
export const inRoom = (key: unknown, room: string) => { const until = typeof key === 'string' ? Number(key.split('.')[0]) : 0; return until > Date.now() && until < Date.now() + 13 * 3600_000 && crypto.timingSafeEqual(crypto.createHash('sha256').update(String(key)).digest(), crypto.createHash('sha256').update(passFor(room, until)).digest()) }

export { pack, unpack } from './docs'
/** Is anything already saved under this name? */
export const hasDoc = async (id: string) => rooms.has(id) || keep().has(id)
/** A document as it is now, whether or not anyone has it open. */
export const readDoc = async (id: string): Promise<Y.Doc> => { const r = rooms.get(id); if (!r) return fromKeep(id); await r.open; const d = new Y.Doc(); Y.applyUpdate(d, Y.encodeStateAsUpdate(r.doc)); return d }

const tellT = new Map<string, NodeJS.Timeout>()
const later = (r: Room) => { clearTimeout(tellT.get(r.id)); tellT.set(r.id, setTimeout(() => { tellT.delete(r.id); if (rooms.get(r.id) === r) settled.forEach(f => f(r.id, r.doc)) }, 2000)); r.saveT ??= setTimeout(() => { r.saveT = undefined; void append(r) }, many() ? 40 : 250) }
/** Add what's new to the log. One write at a time per document; a failed write is kept and tried again. */
function append(r: Room) {
  return r.busy = r.busy.then(async () => {
    const batch = r.unsaved; if (!batch.length) return
    r.unsaved = []
    try { const { size, seq } = await keep().add(r.id, batch); r.logged += size; if (seq != null) far('doc', [r.id, seq]); if (r.logged > FOLD_AT) { await keep().fold(r.id, r.doc); r.logged = 0 } }
    catch (e) { log('could not save', r.id, (e as Error).message); r.unsaved = [...batch, ...r.unsaved]; setTimeout(() => later(r), 2000) }
  })
}
/** Everything to disk, now (shutting down, or about to take a backup). */
export async function saveAll() { await Promise.all([...rooms.values()].map(r => { clearTimeout(r.saveT); r.saveT = undefined; return append(r) })) }

const send = (ws: WebSocket, data: Uint8Array) => { if (ws.readyState === ws.OPEN) ws.send(data, err => { if (err) ws.close() }) }
const message = (type: number, f: (e: enc.Encoder) => void) => { const e = enc.createEncoder(); enc.writeVarUint(e, type); f(e); return enc.toUint8Array(e) }

function getRoom(id: string): Room {
  const had = rooms.get(id)
  if (had) return had
  const doc = new Y.Doc(), awareness = new aw.Awareness(doc)
  awareness.setLocalState(null) // the server has no presence of its own
  const r: Room = { id, doc, awareness, conns: new Map(), open: Promise.resolve(), unsaved: [], logged: 0, busy: Promise.resolve(), out: [], moved: new Set(), sent: new Set() }
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (origin === READ) return
    if (origin !== FAR) { r.unsaved.push(update); later(r) }
    if (r.conns.size <= CROWD) { const m = message(MSG_SYNC, e => sync.writeUpdate(e, update)); r.conns.forEach((_, c) => { if (c !== origin) send(c, m) }); return }
    r.out.push(update)
    r.outT ??= setTimeout(() => { r.outT = undefined; const u = r.out.length > 1 ? Y.mergeUpdates(r.out) : r.out[0]; r.out = []; const m = message(MSG_SYNC, e => sync.writeUpdate(e, u)); r.conns.forEach((_, c) => send(c, m)) }, 30)
  })
  awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
    if (origin && r.conns.has(origin as WebSocket)) {
      const ids = r.conns.get(origin as WebSocket)!
      // Someone who reconnects keeps their id: it moves to the new connection, so the old one closing can't remove them.
      ;[...added, ...updated].forEach(i => { r.conns.forEach((other, c) => { if (c !== origin) other.delete(i) }); ids.add(i) })
      removed.forEach(i => ids.delete(i))
    }
    for (const i of [...added, ...updated, ...removed]) r.moved.add(i)
    if (many() && origin !== FAR) { for (const i of [...added, ...updated, ...removed]) r.sent.add(i); r.sentT ??= setTimeout(() => { r.sentT = undefined; const ids = [...r.sent]; r.sent.clear(); for (const i of ids) far('here', [id, Buffer.from(aw.encodeAwarenessUpdate(awareness, [i])).toString('base64')]) }, 80) }
    const go = () => { r.movedT = undefined; const ids = [...r.moved]; r.moved.clear(); if (!ids.length) return; const m = message(MSG_AWARENESS, e => enc.writeVarUint8Array(e, aw.encodeAwarenessUpdate(awareness, ids))); r.conns.forEach((_, c) => send(c, m)) }
    if (r.conns.size <= CROWD || added.length || removed.length) { clearTimeout(r.movedT); go() } else r.movedT ??= setTimeout(go, 66)
  })
  rooms.set(id, r)
  // Until it's been read, changes wait in line behind the reading (see join).
  r.open = (async () => { replay(doc, id, await keep().read(id), READ); r.logged = await keep().size(id) })()
  if (many()) void r.open.then(() => far('ask', [id])) // who's here on the other servers?
  return r
}

export function join(ws: WebSocket, id: string) {
  const r = getRoom(id), key = passFor(id, Date.now() + 12 * 3600_000); let early: ArrayBuffer[] | null = []
  r.conns.set(ws, new Set())
  ws.binaryType = 'arraybuffer'
  ws.on('message', (data: ArrayBuffer) => { if (early) { if (early.length < 2000) early.push(data); else ws.close(1013, 'too much at once') } else take(data) })
  const take = (data: ArrayBuffer) => {
    try {
      const d = dec.createDecoder(new Uint8Array(data)), type = dec.readVarUint(d)
      if (type === MSG_SYNC) {
        // Viewers may ask for state (step 1) but their updates are dropped.
        if (readOnly.has(ws) && dec.peekVarUint(d) !== sync.messageYjsSyncStep1) return
        const e = enc.createEncoder(); enc.writeVarUint(e, MSG_SYNC)
        sync.readSyncMessage(d, e, r.doc, ws)
        if (enc.length(e) > 1) send(ws, enc.toUint8Array(e))
      } else if (type === MSG_AWARENESS) aw.applyAwarenessUpdate(r.awareness, dec.readVarUint8Array(d), ws)
      else if (type === MSG_SIGNAL) {
        // Call set-up, passed to one person. The sender must hold the id they write from; anything else is dropped.
        const to = dec.readVarUint(d), from = dec.readVarUint(d)
        if (data.byteLength > MAX_SIGNAL || !r.conns.get(ws)?.has(from)) return
        const near = [...r.conns].find(([, ids]) => ids.has(to)); if (near) send(near[0], new Uint8Array(data)); else if (many()) far('pass', [id, to, Buffer.from(data).toString('base64')])
      }
    } catch (err) { log('bad message', id, (err as Error).message); ws.close(1003, 'bad message') }
  }
  let alive = true
  ws.on('pong', () => { alive = true })
  const ping = setInterval(() => { if (!alive) return ws.terminate(); alive = false; ws.ping() }, 30000)
  ws.on('close', () => {
    clearInterval(ping)
    const ids = [...(r.conns.get(ws) ?? [])]; r.conns.delete(ws)
    aw.removeAwarenessStates(r.awareness, ids, null)
    // Last one out: put it away, unless someone comes back while we do.
    if (r.conns.size) return
    if (rooms.get(id) !== r) return
    if (tellT.has(id)) { clearTimeout(tellT.get(id)); tellT.delete(id); settled.forEach(f => f(id, r.doc)) }
    void append(r)
    r.busy = r.busy.then(async () => { if (r.logged) { await keep().fold(r.id, r.doc); r.logged = 0 } }).catch(e => log('could not put away', id, (e as Error).message)).then(() => { if (!r.conns.size && !r.unsaved.length && rooms.get(id) === r) { rooms.delete(id); clearTimeout(r.outT); clearTimeout(r.movedT); r.awareness.destroy(); r.doc.destroy() } })
  })
  // Greet, once it's open: their key, our state vector, then everyone's presence. Then hear what they said meanwhile.
  void r.open.then(() => {
  send(ws, message(MSG_KEY, e => enc.writeVarString(e, key)))
  send(ws, message(MSG_SYNC, e => sync.writeSyncStep1(e, r.doc)))
  const states = [...r.awareness.getStates().keys()]
  if (states.length) send(ws, message(MSG_AWARENESS, e => enc.writeVarUint8Array(e, aw.encodeAwarenessUpdate(r.awareness, states))))
  const first = early ?? []; early = null; first.forEach(take)
  }, e => { log('could not open', id, (e as Error).message); if (rooms.get(id) === r) rooms.delete(id); ws.close(1011, 'could not open') })
}
/** Something that came from storage, or from another server: shown to people here, but not sent back round. */
const READ = 'read', FAR = 'far', ME = crypto.randomUUID()
const far = (what: string, v: unknown[]) => { if (many()) void app.db.tell('room', JSON.stringify([ME, what, ...v])).catch(e => log('tell', (e as Error).message)) }
/** Listen to the other servers. */
export async function startLive() {
  if (!many()) return
  await app.db.hear((ch, text) => {
    if (ch === 'again') { for (const r of rooms.values()) void r.open.then(async () => replay(r.doc, r.id, await keep().read(r.id), FAR)).then(() => far('ask', [r.id])).catch(() => {}); return } // we lost touch for a moment: read it all again
    if (ch !== 'room') return
    const [from, what, id, a, b] = JSON.parse(text) as [string, string, string, any, any], r = rooms.get(id); if (from === ME || !r) return
    if (what === 'doc') void r.open.then(async () => replay(r.doc, id, await keep().one!(id, a) ?? await keep().read(id), FAR)).catch(e => log('from another server', (e as Error).message))
    else if (what === 'here') aw.applyAwarenessUpdate(r.awareness, new Uint8Array(Buffer.from(a, 'base64')), FAR)
    else if (what === 'ask') { for (const ids of r.conns.values()) for (const i of ids) if (r.awareness.getStates().has(i)) far('here', [id, Buffer.from(aw.encodeAwarenessUpdate(r.awareness, [i])).toString('base64')]) }
    else if (what === 'pass') for (const [c, ids] of r.conns) if (ids.has(a)) { send(c, new Uint8Array(Buffer.from(b, 'base64'))); break }
  })
}
export const liveStats = () => ({ rooms: rooms.size, people: [...rooms.values()].reduce((n, r) => n + r.conns.size, 0) })
