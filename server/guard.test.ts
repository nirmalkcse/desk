// What a careful reviewer found, kept from coming back. And the pieces that must never be able to do more than they should: private rooms, plugins, your own AI model.
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
vi.hoisted(() => { process.env.DESK_PRIVATE_HOOKS = 'on'; process.env.DESK_TRUST_DOMAINS = 'corp.test'; process.env.SMTP_URL = 'test:' })
import { makers } from './db.test'
import { serve } from './testing'
import { app } from './api'
import { outbox } from './mail'
import { outside } from './outside'
import { work } from './hooks'
import { admit } from './blind'
import { RULES } from './plugins'
import { aiReady, runAi } from './ai'
import { ics } from '../src/lib/ics'
import { keysFrom, newPrivateId, seal, unseal } from '../src/rooms/sealed'

it('a place that answers one letter at a time is hung up on', async () => {
  const slow = http.createServer((_q, r) => { r.writeHead(200); const t = setInterval(() => r.write('.'), 100); r.on('close', () => clearInterval(t)) }); await new Promise<void>(r => slow.listen(0, r)); const t = Date.now()
  await expect(outside(`http://localhost:${(slow.address() as AddressInfo).port}/`, { ms: 600 })).rejects.toThrow('too long'); expect(Date.now() - t).toBeLessThan(2500); slow.closeAllConnections(); slow.close()
})
it('nothing in a card can add lines to a calendar', () => { const t = ics('x', [{ id: 'a\r\nATTACH:evil', title: 'b\r\nc', day: '2027-01-01', time: '9\r\nX', minutes: NaN as number }, { id: 'bad', title: 'x', at: 'soon' as never }]); expect(t).not.toMatch(/^(ATTACH|X:|c)/m); expect(t).toContain('UID:aATTACHevil@desk'); expect(t.match(/BEGIN:VEVENT/g)).toHaveLength(1) })
it('private rooms: only the link opens a box, and a box is no use anywhere else', async () => {
  const id = newPrivateId(), k = await keysFrom(id), other = await keysFrom(newPrivateId()), box = await seal(k, 1, new TextEncoder().encode('secret plan')); expect(new TextDecoder().decode(await unseal(k, 1, box))).toBe('secret plan'); expect(Buffer.from(box).toString()).not.toContain('secret'); expect(id.split('.')[1]).not.toBe(k.proof)
  await expect(unseal(other, 1, box)).rejects.toThrow(); await expect(unseal(k, 2, box)).rejects.toThrow(); const bad = box.slice(); bad[20] ^= 1; await expect(unseal(k, 1, bad)).rejects.toThrow(); await expect(keysFrom('priv-abcdefgh')).rejects.toThrow()
})
it('plugins are served with rules that leave them nowhere to go', () => { for (const r of ['sandbox allow-scripts;', "default-src 'none'", "connect-src 'none'", "form-action 'none'", "frame-ancestors 'self'"]) expect(RULES).toContain(r); expect(RULES).not.toContain('allow-same-origin') })
it('a model of your own is used if there is one, given another go if it slips, and never trusted blindly', async () => {
  const said: any[] = []; let answers = ['<think>hmm</think>```json\n{"steps":["Open the file","Read it"]}\n```']; const m = http.createServer((q, r) => { let b = ''; q.on('data', c => { b += c }); q.on('end', () => { said.push(JSON.parse(b)); r.setHeader('content-type', 'application/json'); r.end(JSON.stringify({ choices: [{ message: { content: answers.shift() ?? 'no' } }] })) }) }); await new Promise<void>(r => m.listen(0, r))
  process.env.DESK_AI_URL = `http://localhost:${(m.address() as AddressInfo).port}/v1`; process.env.DESK_AI_MODEL = 'tiny'; expect(await aiReady()).toBe('own'); expect(await runAi('breakdown', 'Task: x')).toEqual({ steps: ['Open the file', 'Read it'] }); expect(said[0]).toMatchObject({ model: 'tiny', response_format: { type: 'json_schema' } })
  answers = ['Sure! Here you go', '{"steps":["One"]}']; expect(await runAi('breakdown', 'x')).toEqual({ steps: ['One'] }); answers = ['{"steps":"nope"}', '{}']; await expect(runAi('breakdown', 'x')).rejects.toThrow(/no usable/); delete process.env.DESK_AI_URL; m.close()
})

describe.each(makers)('kept out, on %s', (_n, make) => {
  let s: Awaited<ReturnType<typeof serve>>, ann: any, eve: any; const live = async (t: string, space: string) => { const c = await s.connect(t); c.say({ t: 'open', space, seq: 0 }); await c.until((m: any) => m.ready); return { ...c, push: async (op: string, changes: object[]) => { c.say({ t: 'push', space, op, changes }); return await c.until((m: any) => m.op === op) as any } } }
  beforeAll(async () => { s = await serve(await make()); ann = await s.join('Ann'); eve = await s.join('Eve'); await s.call('POST', 'spaces', { id: 'ann-space', name: 'A' }, ann.token); await s.call('POST', 'spaces', { id: 'eve-space', name: 'E' }, eve.token) }, 60_000)
  afterAll(() => s.close())
  it('someone who signed up with your address first doesn’t stay when your company adds you', async () => {
    const bad = (await s.call('POST', 'auth/signup', { name: 'Not Al', email: 'al@corp.test', password: 'i got here first' })).body.token, key = (await s.call('POST', 'me/keys', { name: 'x', write: true }, bad)).body.token, org = (await s.call('POST', 'orgs', { name: 'Corp' }, ann.token)).body.id; await s.call('POST', `orgs/${org}/domains`, { domain: 'corp.test' }, ann.token); await s.call('POST', `orgs/${org}/domains/corp.test/check`, {}, ann.token); const t = (await s.call('POST', `orgs/${org}/scim`, {}, ann.token)).body.token
    const r = await fetch(`http://localhost:${s.port}/scim/v2/Users`, { method: 'POST', headers: { authorization: `Bearer ${t}` }, body: JSON.stringify({ userName: 'al@corp.test', displayName: 'Al' }) }); expect(r.status).toBe(201); expect((await s.call('GET', 'me', undefined, bad)).status).toBe(401); expect((await s.call('POST', 'auth/login', { email: 'al@corp.test', password: 'i got here first' })).status).toBe(401); expect((await fetch(`http://localhost:${s.port}/api/v1/me`, { headers: { authorization: `Bearer ${key}` } })).status).toBe(401)
  })
  it('a link in an email never points where the person asking said', async () => {
    outbox.length = 0; await new Promise<void>((ok, no) => { const q = http.request({ port: s.port, path: '/api/auth/forgot', method: 'POST', headers: { host: 'evil.example', 'content-type': 'application/json' } }, r => { r.resume(); r.on('end', ok) }); q.on('error', no); q.end(JSON.stringify({ email: ann.email })) }); for (let i = 0; i < 50 && !outbox.length; i++) await new Promise(r => setTimeout(r, 20)); expect(JSON.stringify(outbox)).toContain('#reset-'); expect(JSON.stringify(outbox)).not.toContain('evil.example')
  })
  it('a document’s id can’t be claimed from another space', async () => { const doc = (sp: string) => [{ k: 'things', id: 'doc-one-1', set: { id: 'doc-one-1', spaceId: sp, type: 'doc', name: sp, order: 0, createdAt: 1, updatedAt: 1, data: {} } }], a = await live(ann.token, 'ann-space'), e = await live(eve.token, 'eve-space'); expect((await a.push('1', doc('ann-space'))).changes).toHaveLength(1); expect((await e.push('1', doc('eve-space'))).changes).toHaveLength(0); await a.push('2', [{ k: 'things', id: 'doc-one-1', gone: true }]); expect((await e.push('2', doc('eve-space'))).changes).toHaveLength(0); a.ws.close(); e.ws.close() })
  it('someone who comments can’t ask, clear or forge a yes, and strangers never hear about it', async () => {
    const cal = await s.join('Cal'); await s.call('POST', 'invites/accept', { token: (await s.call('POST', 'spaces/ann-space/invites', { role: 'commenter' }, ann.token)).body.token }, cal.token); const a = await live(ann.token, 'ann-space'), c = await live(cal.token, 'ann-space'), set = (approval: unknown) => [{ k: 'cards', id: 'k', set: { approval } }], now = async () => JSON.parse((await app.db.get("SELECT data FROM space_rows WHERE space_id = 'ann-space' AND id = 'k'"))!.data).approval
    await a.push('3', [{ k: 'cards', id: 'k', set: { id: 'k', spaceId: 'ann-space', title: 'K', approval: null } }]); await c.push('4', set({ by: cal.id, ask: [eve.id], ok: [], no: null })); expect(await now()).toBeNull(); await a.push('5', set({ by: ann.id, ask: [cal.id, ann.id], ok: [], no: null })); await c.push('6', set(null)); expect((await now()).ask).toHaveLength(2)
    await c.push('7', set({ by: eve.id, ask: [eve.id], ok: [cal.id, ann.id], no: null })); expect(await now()).toMatchObject({ by: ann.id, ask: [cal.id, ann.id], ok: [cal.id] }); await a.push('8', set({ by: ann.id, ask: [eve.id, cal.id], ok: [cal.id], no: null })); await new Promise(r => setTimeout(r, 100)); expect((await s.call('GET', 'notices', undefined, eve.token)).body.list).toEqual([]); a.ws.close(); c.ws.close()
  })
  it('an admin can’t reset an account that holds someone’s own things', async () => {
    const org = (await s.call('POST', 'orgs', { name: 'Small' }, ann.token)).body.id, bo = await s.join('Bo'); await s.call('POST', 'orgs/join', { token: (await s.call('POST', `orgs/${org}/invites`, { role: 'member' }, ann.token)).body.invites[0].link.split('#team-')[1] }, bo.token); expect((await s.call('POST', `orgs/${org}/people/${bo.id}/reset-link`, {}, ann.token)).status).toBe(200); await s.call('POST', 'spaces', { id: 'bo-own-space', name: 'Mine' }, bo.token); expect((await s.call('POST', `orgs/${org}/people/${bo.id}/reset-link`, {}, ann.token)).body.error).toBe('has-own-spaces')
    const k = (await s.call('POST', 'me/keys', { name: 'x' }, bo.token)).body.token; await s.call('POST', `orgs/${org}/people/${bo.id}/sign-out`, {}, ann.token); expect((await fetch(`http://localhost:${s.port}/api/v1/me`, { headers: { authorization: `Bearer ${k}` } })).status).toBe(401)
  })
  it('one slow place doesn’t hold up anyone else’s messages', async () => {
    const got: string[] = [], sink = http.createServer((q, r) => { if (q.url === '/slow') return; got.push(q.url!); r.end('ok') }); await new Promise<void>(r => sink.listen(0, r)); const at = `http://localhost:${(sink.address() as AddressInfo).port}`, e = await live(eve.token, 'eve-space')
    for (const p of ['/slow', '/quick']) await s.call('POST', 'spaces/eve-space/hooks', { kind: 'json', url: at + p, events: ['card.created'] }, eve.token); for (let i = 0; i < 6; i++) await e.push(`h${i}`, [{ k: 'cards', id: `h${i}`, set: { id: `h${i}`, spaceId: 'eve-space', title: `${i}` } }]); void work(); for (let i = 0; i < 100 && got.length < 6; i++) await new Promise(r => setTimeout(r, 30)); expect(got).toHaveLength(6); sink.closeAllConnections(); sink.close(); e.ws.close(); await new Promise(r => setTimeout(r, 100))
  })
  it('only an owner can put a plugin in, or change what it is', async () => {
    const ed = await s.join('Ed'); await s.call('POST', 'invites/accept', { token: (await s.call('POST', 'spaces/ann-space/invites', { role: 'editor' }, ann.token)).body.token }, ed.token); const a = await live(ann.token, 'ann-space'), e = await live(ed.token, 'ann-space'), plug = (id: string) => [{ k: 'things', id, set: { id, spaceId: 'ann-space', type: 'plugin', name: 'P', order: 0, createdAt: 1, updatedAt: 1, data: { code: '<p>hi</p>', can: [] } } }]
    expect((await e.push('p1', plug('plug-1'))).t).toBe('no'); expect((await a.push('p2', plug('plug-2'))).t).toBe('ops'); expect((await e.push('p3', [{ k: 'things', id: 'plug-2', set: { 'd:code': '<script>bad</script>' } }])).t).toBe('no'); expect((await e.push('p4', [{ k: 'things', id: 'plug-2', set: { data: { code: 'x' } } }])).t).toBe('no'); expect((await e.push('p5', [{ k: 'things', id: 'plug-2', set: { type: 'plugin' } }])).t).toBe('no'); expect((await e.push('p6', [{ k: 'things', id: 'plug-2', set: { 'd:keep': { n: 1 } } }])).t).toBe('ops')
    expect((await a.push('p8', [{ k: 'things', id: 'goal-1', set: { id: 'goal-1', spaceId: 'ann-space', type: 'goal', name: 'G', order: 0, createdAt: 1, updatedAt: 1, data: { code: 'x' } } }])).t).toBe('ops'); const r = await fetch(`http://localhost:${s.port}/api/plugin/plug-2`); expect(r.headers.get('content-security-policy')).toBe(RULES); expect(await r.text()).toContain('<p>hi</p>'); a.ws.close(); e.ws.close()
  })
  it('a private room lets in whoever has the key, and the first to come decides', async () => { const id = newPrivateId(), k = await keysFrom(id), other = await keysFrom(id.split('.')[0] + '.' + newPrivateId().split('.')[1]); expect(await admit(k.room, k.proof)).toBe(true); expect(await admit(k.room, other.proof)).toBe(false); expect(await admit(k.room, '')).toBe(false); expect(await admit(k.room, k.proof)).toBe(true) })
}, 90_000)
