// Server security checks: npm run check:security. Starts its own server with its own empty folder, so it can never touch real data.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import WebSocket from 'ws'
import * as enc from 'lib0/encoding'
import * as dec from 'lib0/decoding'
import { DatabaseSync } from 'node:sqlite'

const PORT = 8795, BASE = `http://localhost:${PORT}`, HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-security-'))
if (await fetch(`${BASE}/healthz`).then(() => true, () => false)) { console.log(`Something is already running on ${PORT}`); process.exit(1) }
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(DESK_|DATA_DIR|DB_PATH|DATABASE_URL)/.test(k))), server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: { ...env, PORT: String(PORT), DESK_DATA: HOME, DESK_NO_ENVFILE: '1' }, stdio: 'ignore' })
const tidy = () => { server.kill(); setTimeout(() => {}, 0); try { fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch { /* the system clears it later */ } }; process.on('exit', tidy)
for (let i = 0; i < 100 && !await fetch(`${BASE}/healthz`).then(r => r.ok, () => false); i++) await new Promise(r => setTimeout(r, 150))
let failed = 0
const ok = (name: string, v: boolean) => { console.log(`${v ? 'PASS' : 'FAIL'} ${name}`); if (!v) failed++ }
const call = async (path: string, method = 'GET', body?: unknown, token?: string) => {
  const r = await fetch(`${BASE}/api/${path}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, body: await r.json().catch(() => null) as any }
}
const run = Date.now().toString(36)
const user = async (n: string) => (await call('auth/signup', 'POST', { name: n, email: `${n}+${run}@example.com`, password: 'long enough pw' })).body.token as string
/** A live connection, as someone. `got` is everything the server says. */
const live = async (token?: string) => {
  const ws = new WebSocket(`ws://localhost:${PORT}/live`), got: any[] = []; let shut = false
  ws.on('message', d => got.push(JSON.parse(String(d)))); ws.on('close', () => { shut = true }); ws.on('error', () => {})
  await new Promise(r => { ws.on('open', r); ws.on('error', r) }); ws.send(JSON.stringify({ t: 'hi', token }))
  const until = async (f: (m: any) => boolean) => { for (let i = 0; i < 100 && !shut; i++) { const m = got.find(f); if (m) return m; await new Promise(r => setTimeout(r, 20)) } return got.find(f) ?? null }
  return { ws, until, got, say: (m: object) => ws.send(JSON.stringify(m)), shut: () => shut }
}

const owner = await user('owner'), stranger = await user('stranger'), viewer = await user('viewer')
const id = `sec${run}`.slice(0, 20)
ok('owner registers a shared space', (await call('spaces', 'POST', { id, name: 'Secret' }, owner)).status === 201)
ok('a stranger cannot read members (404, not 403)', (await call(`spaces/${id}/members`, 'GET', undefined, stranger)).status === 404)
ok('a stranger cannot claim the same space id', (await call('spaces', 'POST', { id, name: 'Mine now' }, stranger)).status === 409)
ok('no token: API refuses', (await call('me')).status === 401)
ok('forged token: API refuses', (await call('me', 'GET', undefined, 'x'.repeat(32))).status === 401)
{
  const none = await live(), forged = await live('x'.repeat(32)); await new Promise(r => setTimeout(r, 400))
  ok('live connection without a token is closed', none.shut() && !none.got.length); ok('and with a forged one', forged.shut() && !forged.got.length)
  const e = await live(stranger); await e.until(m => m.t === 'hi'); e.say({ t: 'open', space: id, seq: 0 }); ok('a stranger is told the space isn’t there', !!await e.until(m => m.t === 'gone') && !e.got.some(m => m.t === 'rows')); e.ws.close()
  const old = new WebSocket(`ws://localhost:${PORT}/yjs/space-${id}`); ok('the old way into spaces is shut', await new Promise(r => { old.on('open', () => r(false)); old.on('error', () => r(true)); old.on('unexpected-response', () => r(true)) }))
}
const inv = (await call(`spaces/${id}/invites`, 'POST', { role: 'viewer' }, owner)).body.token
ok('viewer joins by invite', (await call('invites/accept', 'POST', { token: inv }, viewer)).body?.role === 'viewer')
ok('a viewer cannot create invites', (await call(`spaces/${id}/invites`, 'POST', { role: 'viewer' }, viewer)).status === 403)
ok('a viewer cannot change roles', (await call(`spaces/${id}/members/${(await call('me', 'GET', undefined, viewer)).body.user.id}`, 'PATCH', { role: 'owner' }, viewer)).status === 403)
ok('an invalid invite is rejected', (await call('invites/accept', 'POST', { token: 'nope' }, stranger)).status === 404)

{
  const o = await live(owner), v = await live(viewer); for (const c of [o, v]) { await c.until(m => m.t === 'hi'); c.say({ t: 'open', space: id, seq: 0 }); await c.until(m => m.ready) }
  o.say({ t: 'push', space: id, op: 'a', changes: [{ k: 'cards', id: 'k', set: { id: 'k', spaceId: id, title: 'Real' } }] }); ok('viewer may read along', (await v.until(m => m.op === 'a'))?.changes[0].set.title === 'Real')
  v.say({ t: 'push', space: id, op: 'b', changes: [{ k: 'cards', id: 'k', set: { title: 'Hacked' } }] }); const no = await v.until(m => m.op === 'b')
  ok('a viewer’s edit is refused by the server, and they’re shown the truth', no?.t === 'no' && no.rows[0].data.title === 'Real' && !o.got.some(m => m.op === 'b')); o.ws.close(); v.ws.close()
}

{ // Other tools: a token is only ever its owner, and only as much of them as was allowed.
  const raw = async (path: string, t: string, method = 'GET', body?: string, h: Record<string, string> = {}) => { const r = await fetch(`${BASE}${path}`, { method, headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json', ...h }, body }); return { status: r.status, text: await r.text() } }
  const ot = (await call('me/keys', 'POST', { name: 'o' }, owner)).body.token, st = (await call('me/keys', 'POST', { name: 's', write: true }, stranger)).body.token, vt = (await call('me/keys', 'POST', { name: 'v', write: true }, viewer)).body.token
  ok('API: a stranger’s token can’t see the space or its cards', (await raw(`/api/v1/spaces/${id}`, st)).status === 404 && (await raw('/api/v1/cards/k', st)).status === 404); ok('API: a read-only token can’t write', (await raw('/api/v1/cards/k', ot, 'PATCH', '{"title":"x"}')).status === 403); ok('API: a viewer’s token can’t either', (await raw('/api/v1/cards/k', vt, 'PATCH', '{"title":"x"}')).status === 403)
  ok('API: a token isn’t a sign-in', (await call('me', 'GET', undefined, ot)).status === 401); ok('API: sign-in tokens aren’t API tokens', (await raw('/api/v1/me', owner)).status === 401)
  ok('AI helper: no token, no answer; not from other sites', (await raw('/mcp', 'x', 'POST', '{}')).status === 401 && (await raw('/mcp', ot, 'POST', '{}', { origin: 'https://evil.example' })).status === 403)
  ok('AI helper: a stranger’s can’t read the space', /isn’t there/.test((await raw('/mcp', st, 'POST', JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'open_space', arguments: { space: id } } }))).text))
  for (const url of ['http://127.0.0.1:1/', 'http://localhost:1/', 'http://169.254.169.254/latest', 'http://[::1]/', 'http://[::ffff:127.0.0.1]/', 'http://2130706433/']) { const h = (await call(`spaces/${id}/hooks`, 'POST', { kind: 'json', url, events: ['card.created'] }, owner)).body.id, t = (await call(`spaces/${id}/hooks/${h}/test`, 'POST', {}, owner)).body; ok(`webhooks can’t reach inside: ${url}`, !t.ok && /private network/.test(t.why)); await call(`spaces/${id}/hooks/${h}`, 'DELETE', undefined, owner) }
  ok('calendars can’t either', (await call('me/calendars', 'POST', { url: 'http://localhost:1/x.ics' }, owner)).status === 422); ok('a viewer can’t connect anything', (await call(`spaces/${id}/code`, 'POST', { kind: 'github' }, viewer)).status === 403)
  const g = (await call(`spaces/${id}/code`, 'POST', { kind: 'github' }, owner)).body; ok('an unsigned message “from GitHub” is refused', (await raw(`/api/in/${g.id}`, 'x', 'POST', '{}', { 'x-github-event': 'push' })).status === 401)
}

const meOwner = (await call('me', 'GET', undefined, owner)).body.user.id
ok('the last owner cannot leave', (await call(`spaces/${id}/members/${meOwner}`, 'DELETE', undefined, owner)).status === 409)

// Call set-up goes to one person, and only from an id the sender holds.
{
  const room = `sec${run}room`
  const join = (cid: number) => new Promise<{ ws: WebSocket; got: string[] }>(res => {
    const ws = new WebSocket(`ws://localhost:${PORT}/yjs/${room}`), got: string[] = []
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

const db = new DatabaseSync(path.join(HOME, 'desk.db'), { readOnly: true })
const pass = (db.prepare('SELECT pass FROM users LIMIT 1').get() as { pass: string }).pass
ok('passwords stored as scrypt hashes', pass.startsWith('scrypt$') && !pass.includes('long enough pw'))
ok('session tokens stored only as hashes', !db.prepare('SELECT 1 FROM sessions WHERE hash = ?').get(owner))
db.close()
console.log(failed ? `${failed} FAILED` : 'all security checks passed')
process.exit(failed ? 1 : 0)
