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
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import type { WebSocket } from 'ws'
import * as Y from 'yjs'
import * as sync from 'y-protocols/sync'
import * as aw from 'y-protocols/awareness'
import * as enc from 'lib0/encoding'
import * as dec from 'lib0/decoding'
import { config } from './config'
import { log } from './http'

export const ROOM_ID = /^[a-z0-9-]{6,48}$/
const MSG_SYNC = 0, MSG_AWARENESS = 1, MSG_SIGNAL = 2, MSG_KEY = 3
const MAX_SIGNAL = 64 * 1024, FOLD_AT = 512 * 1024, CROWD = 24

interface Room {
  id: string; doc: Y.Doc; awareness: aw.Awareness; conns: Map<WebSocket, Set<number>>
  unsaved: Uint8Array[]; saveT?: NodeJS.Timeout; logged: number; busy: Promise<void>
  out: Uint8Array[]; outT?: NodeJS.Timeout; moved: Set<number>; movedT?: NodeJS.Timeout
}
/** Connections that may only read (viewers of a shared space). */
export const readOnly = new WeakSet<WebSocket>()
const rooms = new Map<string, Room>()
/** Called a little after a document settles down, with what's in it. */
export const settled: ((id: string, doc: Y.Doc) => void)[] = []
/** A secret each connection is given, to prove it's really in the room when it asks to join a big call. */
const keys = new Map<string, string>()
export const inRoom = (key: unknown, room: string) => typeof key === 'string' && keys.get(key) === room

fs.mkdirSync(config.rooms, { recursive: true })
const fileOf = (id: string) => path.join(config.rooms, `${id}.bin`), logOf = (id: string) => path.join(config.rooms, `${id}.log`)
/** Is anything already saved under this name? */
export const hasDoc = (id: string) => rooms.has(id) || fs.existsSync(fileOf(id)) || fs.existsSync(logOf(id))

/** Pure: changes as length-prefixed records, and back. A half-written last record (a crash) is ignored. */
export function pack(updates: Uint8Array[]) {
  const b = Buffer.alloc(updates.reduce((n, u) => n + 4 + u.length, 0)); let o = 0
  for (const u of updates) { b.writeUInt32LE(u.length, o); b.set(u, o + 4); o += 4 + u.length }
  return b
}
export function unpack(b: Buffer) {
  const out: Uint8Array[] = []
  for (let o = 0; o + 4 <= b.length;) { const n = b.readUInt32LE(o); if (o + 4 + n > b.length) break; out.push(new Uint8Array(b.subarray(o + 4, o + 4 + n))); o += 4 + n }
  return out
}

/** Read a document from disk without joining it. */
export function readDoc(id: string): Y.Doc {
  const doc = new Y.Doc()
  if (fs.existsSync(fileOf(id))) Y.applyUpdate(doc, fs.readFileSync(fileOf(id)))
  if (fs.existsSync(logOf(id))) for (const u of unpack(fs.readFileSync(logOf(id)))) try { Y.applyUpdate(doc, u) } catch (e) { log('skipped a damaged change in', id, (e as Error).message) }
  return doc
}

const tellT = new Map<string, NodeJS.Timeout>()
const later = (r: Room) => { clearTimeout(tellT.get(r.id)); tellT.set(r.id, setTimeout(() => { tellT.delete(r.id); if (rooms.get(r.id) === r) settled.forEach(f => f(r.id, r.doc)) }, 2000)); r.saveT ??= setTimeout(() => { r.saveT = undefined; void append(r) }, 250) }
/** Add what's new to the log. One write at a time per document; a failed write is kept and tried again. */
function append(r: Room) {
  return r.busy = r.busy.then(async () => {
    const batch = r.unsaved; if (!batch.length) return
    r.unsaved = []; const b = pack(batch)
    try { await fs.promises.appendFile(logOf(r.id), b); r.logged += b.length; if (r.logged > FOLD_AT) await fold(r) }
    catch (e) { log('could not save', r.id, (e as Error).message); r.unsaved = [...batch, ...r.unsaved]; setTimeout(() => later(r), 2000) }
  })
}
async function fold(r: Room) {
  const tmp = fileOf(r.id) + '.tmp', f = await fs.promises.open(tmp, 'w')
  try { await f.writeFile(Y.encodeStateAsUpdate(r.doc)); await f.sync() } finally { await f.close() }
  await fs.promises.rename(tmp, fileOf(r.id)) // atomic: never a half-written document
  await fs.promises.rm(logOf(r.id), { force: true }); r.logged = 0
}
/** Everything to disk, now (shutting down, or about to take a backup). */
export async function saveAll() { await Promise.all([...rooms.values()].map(r => { clearTimeout(r.saveT); r.saveT = undefined; return append(r) })) }

const send = (ws: WebSocket, data: Uint8Array) => { if (ws.readyState === ws.OPEN) ws.send(data, err => { if (err) ws.close() }) }
const message = (type: number, f: (e: enc.Encoder) => void) => { const e = enc.createEncoder(); enc.writeVarUint(e, type); f(e); return enc.toUint8Array(e) }

function getRoom(id: string): Room {
  const had = rooms.get(id)
  if (had) return had
  const doc = readDoc(id), awareness = new aw.Awareness(doc)
  awareness.setLocalState(null) // the server has no presence of its own
  const r: Room = { id, doc, awareness, conns: new Map(), unsaved: [], logged: fs.existsSync(logOf(id)) ? fs.statSync(logOf(id)).size : 0, busy: Promise.resolve(), out: [], moved: new Set() }
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    r.unsaved.push(update); later(r)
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
    const go = () => { r.movedT = undefined; const ids = [...r.moved]; r.moved.clear(); if (!ids.length) return; const m = message(MSG_AWARENESS, e => enc.writeVarUint8Array(e, aw.encodeAwarenessUpdate(awareness, ids))); r.conns.forEach((_, c) => send(c, m)) }
    if (r.conns.size <= CROWD || added.length || removed.length) { clearTimeout(r.movedT); go() } else r.movedT ??= setTimeout(go, 66)
  })
  rooms.set(id, r)
  return r
}

export function join(ws: WebSocket, id: string) {
  const r = getRoom(id), key = crypto.randomBytes(18).toString('base64url')
  r.conns.set(ws, new Set()); keys.set(key, id)
  ws.binaryType = 'arraybuffer'
  ws.on('message', (data: ArrayBuffer) => {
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
        for (const [c, ids] of r.conns) if (ids.has(to)) { send(c, new Uint8Array(data)); break }
      }
    } catch (err) { log('bad message', id, (err as Error).message); ws.close(1003, 'bad message') }
  })
  let alive = true
  ws.on('pong', () => { alive = true })
  const ping = setInterval(() => { if (!alive) return ws.terminate(); alive = false; ws.ping() }, 30000)
  ws.on('close', () => {
    clearInterval(ping); keys.delete(key)
    const ids = [...(r.conns.get(ws) ?? [])]; r.conns.delete(ws)
    aw.removeAwarenessStates(r.awareness, ids, null)
    // Last one out: put it away, unless someone comes back while we do.
    if (r.conns.size) return
    if (tellT.has(id)) { clearTimeout(tellT.get(id)); tellT.delete(id); settled.forEach(f => f(id, r.doc)) }
    void append(r)
    r.busy = r.busy.then(() => (r.logged ? fold(r) : undefined)).catch(e => log('could not put away', id, (e as Error).message)).then(() => { if (!r.conns.size && !r.unsaved.length && rooms.get(id) === r) { rooms.delete(id); clearTimeout(r.outT); clearTimeout(r.movedT); r.awareness.destroy(); r.doc.destroy() } })
  })
  // Greet: their key, our state vector, then everyone's presence.
  send(ws, message(MSG_KEY, e => enc.writeVarString(e, key)))
  send(ws, message(MSG_SYNC, e => sync.writeSyncStep1(e, r.doc)))
  const states = [...r.awareness.getStates().keys()]
  if (states.length) send(ws, message(MSG_AWARENESS, e => enc.writeVarUint8Array(e, aw.encodeAwarenessUpdate(r.awareness, states))))
}
export const liveStats = () => ({ rooms: rooms.size, people: [...rooms.values()].reduce((n, r) => n + r.conns.size, 0) })
