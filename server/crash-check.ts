// What happens when things go wrong: a killed server, a replaced container, a lost database, a restored backup.
// Starts its own server in a temporary folder: npm run check:crash
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import WebSocket from 'ws'
import * as Y from 'yjs'
import * as sync from 'y-protocols/sync'
import * as enc from 'lib0/encoding'
import * as dec from 'lib0/decoding'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-crash-')), PORT = '8797', env = { ...process.env, DESK_NO_ENVFILE: '1', PORT, DESK_DATA: home, DB_PATH: '', DATA_DIR: '', DESK_AI: 'off' } as NodeJS.ProcessEnv
delete env.DB_PATH; delete env.DATA_DIR
let failed = 0
const ok = (n: string, v: boolean, x = '') => { console.log(`${v ? 'PASS' : 'FAIL'} ${n} ${x}`); if (!v) failed++ }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const start = async () => { const p = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env, stdio: ['ignore', 'ignore', 'inherit'] }); for (let i = 0; i < 80; i++) { if (await fetch(`http://localhost:${PORT}/healthz`).then(r => r.ok, () => false)) return p; await wait(150) } throw new Error('server did not start') }
const end = (p: ChildProcess, how: NodeJS.Signals) => new Promise<void>(r => { p.on('exit', () => r()); p.kill(how) })
const tool = (...a: string[]) => new Promise<number>(r => spawn(process.execPath, ['--import', 'tsx', 'server/tools.ts', ...a], { env, stdio: 'ignore' }).on('exit', c => r(c ?? 1)))
const call = async (p: string, body?: unknown, token?: string) => { const r = await fetch(`http://localhost:${PORT}/api/${p}`, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json() as any } }
/** Someone with the document open. */
const open = async (room: string, token = '') => {
  const doc = new Y.Doc(), ws = new WebSocket(`ws://localhost:${PORT}/yjs/${room}?token=${token}`); ws.binaryType = 'arraybuffer'
  const say = (f: (e: enc.Encoder) => void) => { const e = enc.createEncoder(); enc.writeVarUint(e, 0); f(e); if (ws.readyState === 1) ws.send(enc.toUint8Array(e)) }
  ws.on('message', (m: ArrayBuffer) => { const d = dec.createDecoder(new Uint8Array(m)); if (dec.readVarUint(d) !== 0) return; const e = enc.createEncoder(); enc.writeVarUint(e, 0); sync.readSyncMessage(d, e, doc, ws); if (enc.length(e) > 1) ws.send(enc.toUint8Array(e)) })
  doc.on('update', (u, o) => { if (o !== ws) say(e => sync.writeUpdate(e, u)) }); ws.on('error', () => {})
  await new Promise(r => { ws.on('open', r); ws.on('error', r) }); say(e => sync.writeSyncStep1(e, doc)); await wait(250); return { doc, ws }
}

/** Open the space the new way and collect everything in it. */
const live = (token: string) => new Promise<{ rows: any[] }>(r => { const rows: any[] = [], ws = new WebSocket(`ws://localhost:${PORT}/live`); ws.on('open', () => ws.send(JSON.stringify({ t: 'hi', token }))); ws.on('message', d => { const m = JSON.parse(String(d)); if (m.t === 'hi') ws.send(JSON.stringify({ t: 'open', space: 'crashspace', seq: 0 })); if (m.t === 'rows') rows.push(...m.rows); if (m.ready) { ws.terminate(); r({ rows }) } }) })
let server = await start()
const me = (await call('auth/signup', { name: 'Ada', email: 'ada@example.com', password: 'long enough pw' })).body
ok('sign up', !!me.token); await call('spaces', { id: 'crashspace', name: 'Work' }, me.token)
{ // A shared space as older versions kept it: one document.
  const d = new Y.Doc(), put = (t: string, id: string, v: object) => { const m = new Y.Map(); for (const [k, x] of Object.entries(v)) m.set(k, x); d.getMap(t).set(id, m) }
  d.getMap('space').set('name', 'Work'); put('columns', 'col', { id: 'col', spaceId: 'crashspace', name: 'To do', order: 0, done: false }); for (let i = 0; i < 300; i++) put('cards', 'c' + i, { id: 'c' + i, spaceId: 'crashspace', columnId: 'col', title: 'Card ' + i, order: i, labels: [], checklist: [] }); d.getMap('comments').set('m', { id: 'm', card: 'c7', by: me.user.id, name: 'Ada', color: 1, text: 'Hi', at: 5 })
  fs.writeFileSync(path.join(home, 'rooms', 'space-crashspace.bin'), Y.encodeStateAsUpdate(d))
}
// Type without a pause for seven seconds, then pull the plug.
const a = await open('rcrashroom'); let n = 0
for (const t = Date.now(); Date.now() - t < 7000;) { a.doc.getArray('lines').push([++n]); await wait(40) }
await end(server, 'SIGKILL'); a.ws.terminate(); server = await start()
const b = await open('rcrashroom'), kept = b.doc.getArray('lines').length
ok('killed mid-typing: at most a second is lost', n - kept <= 25, `${kept} of ${n} changes kept`)
ok('accounts survive', (await call('me', undefined, me.token)).status === 200)
b.doc.getMap('x').set('late', 'yes'); await wait(60); await end(server, 'SIGTERM'); b.ws.terminate()
if (process.platform === 'win32') console.log('     (Windows stops programs abruptly, so a kind shutdown is only tested elsewhere)')
// A backup, then a disaster, then the backup.
ok('a backup can be made', await tool('backup') === 0); const name = fs.readdirSync(path.join(home, 'backups')).filter(f => /^\d/.test(f)).at(-1)!
fs.rmSync(path.join(home, 'desk.db')); for (const x of ['-wal', '-shm']) fs.rmSync(path.join(home, 'desk.db' + x), { force: true })
server = await start()
const thief = (await call('auth/signup', { name: 'Eve', email: 'eve@example.com', password: 'long enough pw' })).body
ok('with the database lost, nobody can claim what was saved', (await call('spaces', { id: 'crashspace', name: 'Mine now' }, thief.token)).status === 409)
await end(server, 'SIGKILL'); ok('the backup can be restored', await tool('restore', name) === 0); server = await start()
ok('and everyone is back', (await call('me', undefined, me.token)).body?.spaces?.[0]?.id === 'crashspace'); const c = await open('rcrashroom'); ok('with their work', c.doc.getArray('lines').length >= kept - 1); c.ws.terminate()
const back = await live(me.token); ok('a space from an older version was moved over, whole', back.rows.filter((r: any) => r.k === 'cards').length === 300 && back.rows.find((r: any) => r.id === 'c7')?.data.title === 'Card 7' && back.rows.some((r: any) => r.k === 'comments'))
await end(server, 'SIGKILL'); await wait(300); fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 })
console.log(failed ? `${failed} FAILED` : 'all crash checks passed'); process.exit(failed ? 1 : 0)
