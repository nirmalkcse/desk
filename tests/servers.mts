// Several Desk servers on one real Postgres: people on different ones work together, and when one is
// switched off midway, nothing that was saved is lost. npm run check:servers
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import WebSocket from 'ws'
import pg from 'pg'
import * as Y from 'yjs'
import { WebsocketProvider } from 'y-websocket'
import { realPostgres } from './pg.mts'
let bad = 0; const ok = (n: string, v: unknown, x = '') => { if (!v) bad++; console.log(v ? 'PASS' : 'FAIL', n, x) }, wait = (ms: number) => new Promise(r => setTimeout(r, ms)), until = async (f: () => unknown, ms = 8000) => { for (const t = Date.now(); Date.now() - t < ms; await wait(25)) if (await f()) return true; return false }
const db = await realPostgres(), home = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-two-')), PORTS = [8791, 8792], up: (ChildProcess | null)[] = [null, null]
const clean = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(DESK_|DATA_DIR|DB_PATH|DATABASE_URL)/.test(k))), DESK_NO_ENVFILE: '1' }
const start = async (i: number) => { up[i] = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: { ...clean, PORT: String(PORTS[i]), DESK_DATA: home, DATABASE_URL: db.url, DESK_BACKUPS: '0' }, stdio: ['ignore', process.env.LOUD ? 'inherit' : 'ignore', 'inherit'] }); ok(`server ${i + 1} is up`, await until(() => fetch(`http://localhost:${PORTS[i]}/healthz`).then(r => r.ok, () => false), 20_000)) }
await Promise.all([start(0), start(1)]) // both at once, on an empty database: they mustn't trip over each other
const call = async (i: number, m: string, p: string, b?: unknown, t?: string) => { const r = await fetch(`http://localhost:${PORTS[i]}/api/${p}`, { method: m, headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) }, body: b ? JSON.stringify(b) : undefined }); return await r.json() as any }
const ann = await call(0, 'POST', 'auth/signup', { name: 'Ann', email: 'ann@x.co', password: 'a long password' }), ben = await call(1, 'POST', 'auth/signup', { name: 'Ben', email: 'ben@x.co', password: 'a long password' }), S = 'two-servers'
await call(0, 'POST', 'spaces', { id: S, name: 'Two' }, ann.token); await call(1, 'POST', 'invites/accept', { token: (await call(0, 'POST', `spaces/${S}/invites`, { role: 'editor' }, ann.token)).token }, ben.token)

/** Someone working: keeps what hasn't been answered for, and sends it again after reconnecting, like the app does. */
class Person {
  rows = new Map<string, any>(); seq = 0; out = new Map<string, object[]>(); ws!: WebSocket; who = new Map<string, any>(); ready = false; stopped = false; resyncs = 0
  constructor(public token: string, public at: number) { this.link() }
  link() {
    if (this.stopped) return; const ws = this.ws = new WebSocket(`ws://localhost:${PORTS[this.at]}/live`); ws.on('error', () => {}); ws.on('open', () => ws.send(JSON.stringify({ t: 'hi', token: this.token })))
    ws.on('close', () => { this.ready = false; this.who.clear(); if (!this.stopped) { this.at = 1 - this.at; setTimeout(() => this.link(), 100) } }) // the other server picks them up
    ws.on('message', d => { const m = JSON.parse(String(d))
      if (m.t === 'hi') ws.send(JSON.stringify({ t: 'open', space: S, seq: this.seq }))
      else if (m.t === 'rows') { for (const r of m.rows) if (r.data) this.rows.set(r.k + r.id, r.data); else this.rows.delete(r.k + r.id); if (m.seq != null) this.seq = m.seq; if (m.ready) { this.ready = true; for (const [op, changes] of this.out) this.send(op, changes) } }
      else if (m.t === 'ops') { this.out.delete(m.op); for (const c of m.changes) if (c.gone) this.rows.delete(c.k + c.id); else this.rows.set(c.k + c.id, { ...this.rows.get(c.k + c.id), ...c.set }); if (m.seq > this.seq + 1) this.resyncs++; this.seq = m.seq }
      else if (m.t === 'ack') this.out.delete(m.op)
      else if (m.t === 'no' && m.retry) setTimeout(() => { const o = this.out.get(m.op); if (o) this.send(m.op, o) }, 200)
      else if (m.t === 'who') { if (m.all) { this.who.clear(); for (const w of m.all) this.who.set(w.sid, w) } for (const w of m.set ?? []) this.who.set(w.sid, w); for (const g of m.gone ?? []) this.who.delete(g) } })
  }
  send(op: string, changes: object[]) { if (this.ws.readyState === 1 && this.ready) this.ws.send(JSON.stringify({ t: 'push', space: S, op, changes })) }
  push(changes: object[]) { const op = Math.random().toString(36).slice(2); this.out.set(op, changes); this.send(op, changes) }
}
const A = new Person(ann.token, 0), B = new Person(ben.token, 1); await until(() => A.ready && B.ready)
const card = (id: string, x = {}) => ({ k: 'cards', id, set: { id, spaceId: S, title: id, ...x } })
A.push([card('one')]); ok('a card made on one server appears on the other', await until(() => B.rows.get('cardsone')?.title === 'one')); B.push([{ k: 'cards', id: 'one', set: { title: 'Two' } }]); ok('and back', await until(() => A.rows.get('cardsone')?.title === 'Two'))
ok('each sees the other is here', await until(() => [...A.who.values()].some(w => w.name === 'Ben') && [...B.who.values()].some(w => w.name === 'Ann')))
// A document, and a room, with people on both
const DOC = 'doc-11111111'; A.push([{ k: 'things', id: '11111111', set: { id: '11111111', spaceId: S, type: 'doc', name: 'Plan', order: 0, createdAt: 1, updatedAt: 1, data: {} } }]); await until(() => B.rows.has('things11111111'))
const doc = (i: number, id: string, token?: string) => { const d = new Y.Doc(), p = new WebsocketProvider(`ws://localhost:${PORTS[i]}/yjs`, id, d, { WebSocketPolyfill: WebSocket as any, disableBc: true, ...(token ? { protocols: ['desk', `desk.token.${token}`] } : {}), maxBackoffTime: 500 }); return { d, p, t: d.getText('t') } }
const da = doc(0, DOC, ann.token), dbb = doc(1, DOC, ben.token); da.t.insert(0, 'Hello'); ok('a document is written on two servers at once', await until(() => dbb.t.toString() === 'Hello')); dbb.t.insert(5, ' there'); ok('both ways', await until(() => da.t.toString() === 'Hello there'))
da.p.awareness.setLocalStateField('user', { name: 'Ann' }); ok('and you see each other’s cursors', await until(() => [...dbb.p.awareness.getStates().values()].some(s => s.user?.name === 'Ann')))
const late = doc(1, DOC, ben.token); ok('someone arriving later sees what’s there, and who', await until(() => late.t.toString() === 'Hello there' && [...late.p.awareness.getStates().values()].some(s => s.user?.name === 'Ann')))
da.t.insert(0, '#'.repeat(60_000)); ok('even something too big for one message', await until(() => dbb.t.length === 60_011)); da.t.delete(0, 60_000); await until(() => dbb.t.length === 11)
// The database line drops for a moment
const admin = new pg.Client(db.url); await admin.connect(); await admin.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query LIKE 'LISTEN%' OR query LIKE '%pg_notify%' AND pid <> pg_backend_pid()"); A.push([card('while-deaf')]); da.t.insert(0, '>'); ok('if servers lose touch, they catch up by themselves', await until(() => B.rows.has('cardswhile-deaf') && dbb.t.toString().startsWith('>'), 15_000))
// Everyone works, hard, and one server is switched off in the middle
const crowd = Array.from({ length: 12 }, (_, i) => new Person(i % 2 ? ben.token : ann.token, i % 2)); await until(() => crowd.every(c => c.ready)); const made = new Set<string>(); let n = 0
const busy = (async () => { for (let k = 0; k < 150; k++) { for (const c of crowd) { const id = `c${n++}`; made.add(id); c.push([card(id, { notes: 'x'.repeat(50) }), { k: 'cards', id: 'one', set: { title: `T${n}` } }]) } if (k % 5 === 0) { da.t.insert(da.t.length, 'a'); dbb.t.insert(dbb.t.length, 'b') } await wait(15) } })()
await wait(900); up[0]!.kill('SIGKILL'); console.log('     server 1 switched off'); (da.p as any).serverUrl = (da.p as any).serverUrl.replace(':8791', ':8792'); await busy
ok('everyone finds the other server and finishes', await until(() => crowd.every(c => c.ready && !c.out.size), 30_000), `${crowd.reduce((a, c) => a + c.out.size, 0)} unsent`)
const truth = new Map((await admin.query("SELECT id, data FROM space_rows WHERE space_id = $1 AND kind = 'cards' AND gone = 0", [S])).rows.map(r => [r.id, JSON.parse(r.data)])), lost = [...made].filter(i => !truth.has(i)); ok(`all ${made.size.toLocaleString('en')} cards were kept`, !lost.length, lost.slice(0, 3).join())
const nums = [...truth.values()].map(c => c.n); ok('every card has its own number', new Set(nums).size === nums.length)
ok('and everyone sees the same thing', await until(() => [...crowd, A, B].every(c => [...truth].every(([id]) => c.rows.has('cards' + id)) && c.rows.get('cardsone').title === truth.get('one').title), 15_000))
const want = (t: Y.Text, ch: string) => t.toString().split(ch).length - 1; ok('the document kept every letter, from both', await until(() => da.t.toString() === dbb.t.toString() && want(da.t, 'a') === 30 && want(da.t, 'b') === 30, 20_000), `${want(dbb.t, 'a')} and ${want(dbb.t, 'b')}`)
ok('people on the dead server are no longer shown as here', await until(() => B.who.size === crowd.length + 2, 50_000), String(B.who.size))
await start(0); const back = new Person(ann.token, 0); ok('switched on again, it has everything', await until(() => back.ready && back.rows.size === B.rows.size, 15_000))
for (const c of [...crowd, A, B, back]) { c.stopped = true; c.ws.terminate() } for (const d of [da, dbb, late]) d.p.destroy(); await admin.end(); up.forEach(u => u?.kill()); await wait(600); await db.stop(); fs.rmSync(home, { recursive: true, force: true }); console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); process.exit(bad ? 1 : 0)
