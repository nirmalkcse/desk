// Server security checks, run against a live server: npx tsx server/security-check.ts
import WebSocket from 'ws'
import * as Y from 'yjs'
import * as sync from 'y-protocols/sync'
import * as enc from 'lib0/encoding'
import * as dec from 'lib0/decoding'
import { DatabaseSync } from 'node:sqlite'

const BASE = `http://localhost:${process.env.PORT ?? 8787}`
let failed = 0
const ok = (name: string, v: boolean) => { console.log(`${v ? 'PASS' : 'FAIL'} ${name}`); if (!v) failed++ }
const call = async (path: string, method = 'GET', body?: unknown, token?: string) => {
  const r = await fetch(`${BASE}/api/${path}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, body: await r.json().catch(() => null) as any }
}
const run = Date.now().toString(36)
const user = async (n: string) => (await call('auth/signup', 'POST', { name: n, email: `${n}+${run}@example.com`, password: 'long enough pw' })).body.token as string
const wsOpen = (id: string, token?: string) => new Promise<WebSocket | null>(res => {
  const ws = new WebSocket(`ws://localhost:${process.env.PORT ?? 8787}/yjs/space-${id}${token ? `?token=${token}` : ''}`)
  ws.on('open', () => res(ws)); ws.on('error', () => res(null)); ws.on('unexpected-response', () => res(null))
})

const owner = await user('owner'), stranger = await user('stranger'), viewer = await user('viewer')
const id = `sec${run}`.slice(0, 20)
ok('owner registers a shared space', (await call('spaces', 'POST', { id, name: 'Secret' }, owner)).status === 201)
ok('a stranger cannot read members (404, not 403)', (await call(`spaces/${id}/members`, 'GET', undefined, stranger)).status === 404)
ok('a stranger cannot claim the same space id', (await call('spaces', 'POST', { id, name: 'Mine now' }, stranger)).status === 409)
ok('no token: API refuses', (await call('me')).status === 401)
ok('forged token: API refuses', (await call('me', 'GET', undefined, 'x'.repeat(32))).status === 401)
ok('WebSocket without token is refused', (await wsOpen(id)) === null)
ok('WebSocket with a stranger token is refused', (await wsOpen(id, stranger)) === null)
const inv = (await call(`spaces/${id}/invites`, 'POST', { role: 'viewer' }, owner)).body.token
ok('viewer joins by invite', (await call('invites/accept', 'POST', { token: inv }, viewer)).body?.role === 'viewer')
ok('a viewer cannot create invites', (await call(`spaces/${id}/invites`, 'POST', { role: 'viewer' }, viewer)).status === 403)
ok('a viewer cannot change roles', (await call(`spaces/${id}/members/${(await call('me', 'GET', undefined, viewer)).body.user.id}`, 'PATCH', { role: 'owner' }, viewer)).status === 403)
ok('an invalid invite is rejected', (await call('invites/accept', 'POST', { token: 'nope' }, stranger)).status === 404)

// Positive control: the owner writes a name, so we know reading works.
{
  const ow = await wsOpen(id, owner)
  const od = new Y.Doc(); od.getMap('space').set('name', 'Real name')
  const oe = enc.createEncoder(); enc.writeVarUint(oe, 0); sync.writeUpdate(oe, Y.encodeStateAsUpdate(od))
  ow!.send(enc.toUint8Array(oe)); await new Promise(r => setTimeout(r, 300)); ow!.close()
}
// A viewer sends a real Yjs edit straight over the socket: the server must drop it.
const ws = await wsOpen(id, viewer)
ok('viewer may connect (read)', ws !== null)
const d = new Y.Doc(); d.getMap('space').set('hacked', 'yes')
const e = enc.createEncoder(); enc.writeVarUint(e, 0); sync.writeUpdate(e, Y.encodeStateAsUpdate(d))
ws!.send(enc.toUint8Array(e)); await new Promise(r => setTimeout(r, 400)); ws!.close()
const ows = await wsOpen(id, owner)
const got = await new Promise<string | undefined>(res => {
  const doc = new Y.Doc(); ows!.binaryType = 'arraybuffer'
  ows!.on('message', (m: ArrayBuffer) => { const u8 = new Uint8Array(m); if (u8[0] !== 0) return; try { const de = dec.createDecoder(u8); dec.readVarUint(de); const enc2 = enc.createEncoder(); sync.readSyncMessage(de, enc2, doc, null) } catch { /* ignore */ } })
  const q = enc.createEncoder(); enc.writeVarUint(q, 0); sync.writeSyncStep1(q, doc); ows!.send(enc.toUint8Array(q))
  setTimeout(() => { const m = doc.getMap('space'); res(`${m.get('name')}|${m.get('hacked') ?? 'absent'}`); ows!.close() }, 500)
})
ok(`viewer edit was dropped by the server (${got})`, got === 'Real name|absent')

const meOwner = (await call('me', 'GET', undefined, owner)).body.user.id
ok('the last owner cannot leave', (await call(`spaces/${id}/members/${meOwner}`, 'DELETE', undefined, owner)).status === 409)

// Call set-up goes to one person, and only from an id the sender holds.
{
  const room = `sec${run}room`
  const join = (cid: number) => new Promise<{ ws: WebSocket; got: string[] }>(res => {
    const ws = new WebSocket(`ws://localhost:${process.env.PORT ?? 8787}/yjs/${room}`), got: string[] = []
    ws.binaryType = 'arraybuffer'
    ws.on('message', (m: ArrayBuffer) => { const de = dec.createDecoder(new Uint8Array(m)); if (dec.readVarUint(de) === 2) { dec.readVarUint(de); got.push(`${dec.readVarUint(de)}:${dec.readVarString(de)}`) } })
    ws.on('open', () => {
      const a = enc.createEncoder(), u = enc.createEncoder() // say hello, so the server knows this id is ours
      enc.writeVarUint(u, 1); enc.writeVarUint(u, cid); enc.writeVarUint(u, 1); enc.writeVarString(u, JSON.stringify({ user: { id: `u${cid}` } }))
      enc.writeVarUint(a, 1); enc.writeVarUint8Array(a, enc.toUint8Array(u)); ws.send(enc.toUint8Array(a)); res({ ws, got })
    })
  })
  const signal = (from: number, to: number, text: string) => { const x = enc.createEncoder(); enc.writeVarUint(x, 2); enc.writeVarUint(x, to); enc.writeVarUint(x, from); enc.writeVarString(x, text); return enc.toUint8Array(x) }
  const a = await join(11), b = await join(22), c = await join(33)
  await new Promise(r => setTimeout(r, 200))
  a.ws.send(signal(11, 22, 'hello')); c.ws.send(signal(11, 22, 'forged')); a.ws.send(signal(11, 22, 'x'.repeat(70_000)))
  await new Promise(r => setTimeout(r, 300))
  ok('call set-up reaches only the person it is for', b.got.includes('11:hello') && c.got.length === 0)
  ok('call set-up sent under someone else’s id is dropped', !b.got.some(x => x.includes('forged')))
  ok('oversized call messages are dropped', b.got.length === 1)
  for (const x of [a, b, c]) x.ws.close()
}

{
  const r = await fetch(BASE), h = r.headers
  ok('browsers are told to run only our scripts and never to frame us', (h.get('content-security-policy') ?? '').includes("script-src 'self'") && h.get('x-frame-options') === 'DENY' && h.get('x-content-type-options') === 'nosniff')
  ok('AI needs someone signed in', (await call('ai', 'POST', { task: 'ask', input: {} })).status === 401)
  const c = await call('call', 'POST', { room: 'rsecurity1', identity: 'x' })
  ok('no call pass or relay password for someone who isn’t in the room', c.status === 403 || (c.body?.mode === 'direct' && !JSON.stringify(c.body).includes('credential')))
  ok('oversized requests are refused', (await call('auth/login', 'POST', { email: 'x'.repeat(300_000) })).status === 413)
  ok('broken requests are refused politely', (await fetch(`${BASE}/api/auth/login`, { method: 'POST', body: '{oops' })).status === 400 && (await fetch(`${BASE}/%E0%A4%A`)).status === 400)
  const t = async (email: string) => { const a = performance.now(); await call('auth/login', 'POST', { email, password: 'not the password' }); return performance.now() - a }
  await t('warm@example.com'); const real = await t(`owner+${run}@example.com`), none = await t(`nobody+${run}@example.com`)
  ok(`an unknown email takes as long as a known one (${real.toFixed(0)} and ${none.toFixed(0)} ms)`, none > real * 0.4)
}

const db = new DatabaseSync(process.env.DB_PATH ?? 'data/desk.db', { readOnly: true })
const pass = (db.prepare('SELECT pass FROM users LIMIT 1').get() as { pass: string }).pass
ok('passwords stored as scrypt hashes', pass.startsWith('scrypt$') && !pass.includes('long enough pw'))
ok('session tokens stored only as hashes', !db.prepare('SELECT 1 FROM sessions WHERE hash = ?').get(owner))
console.log(failed ? `${failed} FAILED` : 'all security checks passed')
process.exit(failed ? 1 : 0)
