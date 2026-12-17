/*
 * Private rooms. What's said and written in them is locked in the browser before it leaves, with a key
 * that's only in the room's link (the part after #, which browsers never send). This server passes locked
 * boxes between people and keeps them for whoever comes later. It can't open them, and neither can
 * anyone who takes a copy of the database.
 *
 * It does know that a room exists, how big it is, and when someone is connected. People get in with a
 * proof made from the key, which says nothing about the key itself.
 */
import crypto from 'node:crypto'
import type { WebSocket } from 'ws'
import { app } from './api'
import { sha } from './auth'
import { log } from './http'
import { passFor } from './live'

export const PRIVATE = /^priv-[a-z0-9]{8,40}$/
const BOX = 1, FLEETING = 2, WHOLE = 3, READY = 4, BIGGEST = 30 * 1024 * 1024, ME = crypto.randomUUID()
interface Room { conns: Set<WebSocket>; size: number }
const rooms = new Map<string, Room>()
const head = (type: number, seq: number, box: Uint8Array) => { const b = Buffer.alloc(9 + box.length); b[0] = type; b.writeDoubleLE(seq, 1); b.set(box, 9); return b }
const give = (id: string, b: Buffer, but?: WebSocket) => rooms.get(id)?.conns.forEach(c => { if (c !== but && c.readyState === 1) c.send(b) })
const far = (id: string, b: Buffer) => { if (app.db.kind === 'postgres') void app.db.tell('blind', JSON.stringify([ME, id, b.toString('base64')])) }
export async function startBlind() { await app.db.hear((ch, t) => { if (ch !== 'blind') return; const [from, id, b] = JSON.parse(t); if (from !== ME) give(id, Buffer.from(b, 'base64')) }) }

/** May they in? The first to come sets the proof; after that it has to match. */
export async function admit(id: string, proof: string): Promise<boolean> {
  if (!PRIVATE.test(id) || !/^[\w-]{40,60}$/.test(proof)) return false
  await app.db.run('INSERT INTO blind_rooms (id, proof, at) VALUES (?, ?, ?) ON CONFLICT (id) DO NOTHING', id, sha(proof), Date.now())
  const had = (await app.db.get<{ proof: string }>('SELECT proof FROM blind_rooms WHERE id = ?', id))!.proof, mine = sha(proof); return had.length === mine.length && crypto.timingSafeEqual(Buffer.from(had), Buffer.from(mine))
}
export function joinBlind(ws: WebSocket, id: string) {
  const r = rooms.get(id) ?? { conns: new Set<WebSocket>(), size: 0 }; rooms.set(id, r); let line: Promise<unknown> = Promise.resolve(), waiting = 0, alive = true
  const ping = setInterval(() => { if (!alive) return ws.terminate(); alive = false; ws.ping() }, 30_000); ws.on('pong', () => { alive = true })
  // First what's kept, then a place in the room, in line so that nothing slips between.
  line = (async () => {
    r.conns.add(ws); const rows = await app.db.all<{ seq: number; data: string }>('SELECT seq, data FROM blind_log WHERE room = ? ORDER BY seq', id); r.size = rows.reduce((n, x) => n + x.data.length, 0)
    for (const x of rows) ws.send(head(BOX, x.seq, Buffer.from(x.data, 'base64'))); ws.send(head(READY, rows.at(-1)?.seq ?? 0, Buffer.from(passFor(id, Date.now() + 12 * 3600_000))))
  })().catch(e => { log('private room', (e as Error).message); ws.close(1011) })
  ws.on('message', (d: Buffer, binary: boolean) => {
    const b = Buffer.isBuffer(d) ? d : Buffer.from(d as never); if (!binary || b.length < 30) return ws.close(1003, 'bad message'); if (++waiting > 2000) return ws.close(1013, 'too much at once')
    line = line.then(async () => {
      const type = b[0], upto = b.readDoubleLE(1), box = b.subarray(9)
      if (type === FLEETING) { const m = head(FLEETING, 0, box); give(id, m, ws); far(id, m) }
      else if (type === BOX || type === WHOLE) {
        if (r.size + box.length * 1.34 > BIGGEST && type === BOX) return ws.close(4009, 'full')
        const text = box.toString('base64'), seq = await app.db.tx(async q => {
          const seq = (await q.get<{ last: number }>('UPDATE blind_rooms SET last = last + 1 WHERE id = ? RETURNING last', id))!.last
          if (type === WHOLE && Number.isFinite(upto) && upto >= 0) await q.run('DELETE FROM blind_log WHERE room = ? AND seq <= ?', id, Math.floor(upto))
          await q.run('INSERT INTO blind_log (room, seq, data) VALUES (?, ?, ?)', id, seq, text); return seq
        })
        r.size = type === WHOLE ? text.length : r.size + text.length; const m = head(BOX, seq, box); give(id, m, ws); far(id, m)
      } else ws.close(1003, 'bad message')
    }).catch(e => { log('private room', (e as Error).message); ws.close(1011) }).finally(() => { waiting-- })
  })
  ws.on('error', () => ws.terminate()); ws.on('close', () => { clearInterval(ping); r.conns.delete(ws); if (!r.conns.size && rooms.get(id) === r) rooms.delete(id) })
}
