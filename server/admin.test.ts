// Whoever runs the server: only proved owners of a listed address (or someone another admin made one), a one-time
// code for a server that can't send email, and admin pages that don't exist for anyone else. Plus everyone's photo.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
vi.hoisted(() => { process.env.DESK_ADMINS = 'boss1@example.com, cat3@example.com' })
import { makers } from './db.test'
import { serve } from './testing'
import { app } from './api'
import { offerSetupCode, setupCodeNow } from './admin'

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)])

describe.each(makers)('server admins, on %s', (_n, make) => {
  let s: Awaited<ReturnType<typeof serve>>, boss: any, eve: any, cat: any
  beforeAll(async () => { s = await serve(await make()); boss = await s.join('Boss'); eve = await s.join('Eve'); cat = await s.join('Cat'); await offerSetupCode() })
  afterAll(async () => { await s.close() })
  const routes: [string, string, object?][] = [['GET', 'admin/overview'], ['GET', 'admin/people'], ['GET', 'admin/orgs'], ['GET', 'admin/checks'], ['GET', 'admin/joining'],
    ['PATCH', 'admin/joining', { mode: 'open' }], ['POST', 'admin/backup'], ['POST', 'admin/checks/mail'], ['POST', 'admin/people/x/off', { off: true }]]

  it('is invisible to everyone else, and to a listed address nobody has proved yet', async () => {
    for (const t of [eve.token, boss.token]) for (const [m, p, b] of routes) expect((await s.call(m, p, b, t)).status, `${m} ${p}`).toBe(404)
    expect((await s.call('GET', 'me', undefined, boss.token)).body.admin).toBe(false)
    expect((await s.call('GET', 'admin/overview')).status).toBe(401)
  })

  it('can be claimed with the code from the log, only by a listed person, only with the right code', async () => {
    expect(setupCodeNow()).toMatch(/^[0-9A-F]{12}$/)
    expect((await s.call('GET', 'admin/claimable', undefined, eve.token)).body.claimable).toBe(false)
    expect((await s.call('GET', 'admin/claimable', undefined, boss.token)).body.claimable).toBe(true)
    expect((await s.call('POST', 'admin/claim', { code: setupCodeNow() }, eve.token)).status).toBe(404)
    expect((await s.call('POST', 'admin/claim', { code: '000000000000' }, boss.token)).status).toBe(400)
    const code = setupCodeNow()!
    expect((await s.call('POST', 'admin/claim', { code: code.toLowerCase().replace(/(.{4})/g, '$1-') }, boss.token)).body.admin).toBe(true)
    expect(setupCodeNow()).toBeNull()
    expect((await s.call('GET', 'me', undefined, boss.token)).body.admin).toBe(true)
    expect((await s.call('GET', 'admin/overview', undefined, boss.token)).body.people).toBe(3)
  })

  it('counts a listed address once its owner has proved it', async () => {
    expect((await s.call('GET', 'me', undefined, cat.token)).body.admin).toBe(false)
    await app.db.run('UPDATE users SET verified = ? WHERE id = ?', Date.now(), cat.id)
    expect((await s.call('GET', 'me', undefined, cat.token)).body.admin).toBe(true)
  })

  it('looks after people, writes down what it did, and never locks itself out', async () => {
    const people = (await s.call('GET', 'admin/people', undefined, boss.token)).body
    expect(people.map((p: any) => p.name).sort()).toEqual(['Boss', 'Cat', 'Eve'])
    expect(people.find((p: any) => p.name === 'Eve').admin).toBe(false)
    expect((await s.call('POST', `admin/people/${boss.id}/off`, { off: true }, boss.token)).status).toBe(400)
    expect((await s.call('POST', `admin/people/${boss.id}/admin`, { admin: false }, boss.token)).status).toBe(400)
    expect((await s.call('POST', `admin/people/${eve.id}/off`, { off: true }, boss.token)).body.off).toBe(true)
    expect((await s.call('GET', 'me', undefined, eve.token)).status).toBe(401)
    await s.call('POST', `admin/people/${eve.id}/off`, { off: false }, boss.token)
    expect((await s.call('POST', `admin/people/${eve.id}/admin`, { admin: true }, boss.token)).body.admin).toBe(true)
    const reset = (await s.call('POST', `admin/people/${eve.id}/reset`, {}, boss.token)).body
    expect(reset.sent).toBe(false); expect(reset.link).toMatch(/#reset-/)
    const acts = (await app.db.all("SELECT action FROM audit WHERE action LIKE 'admin.%'")).map(r => r.action)
    expect(acts).toEqual(expect.arrayContaining(['admin.claimed', 'admin.switched-off', 'admin.switched-on', 'admin.made-admin', 'admin.reset-link']))
  })

  it('decides who may join', async () => {
    expect((await s.call('PATCH', 'admin/joining', { mode: 'domains', domains: ['@Acme.test', 'not a domain'] }, boss.token)).body).toEqual({ mode: 'domains', domains: ['acme.test'] })
    expect((await s.call('POST', 'auth/signup', { name: 'Out', email: 'out@else.test', password: 'a long password' })).status).toBeGreaterThanOrEqual(400)
    expect((await s.call('POST', 'auth/signup', { name: 'In', email: 'in@acme.test', password: 'a long password' })).status).toBe(201)
    expect((await s.call('GET', 'auth/ways')).body.signup).toBe('invite')
    // The app opens on the front door unless the server says otherwise (DESK_DOOR=off).
    expect((await s.call('GET', 'auth/ways')).body.door).toBe(process.env.DESK_DOOR !== 'off')
    await s.call('PATCH', 'admin/joining', { mode: 'open' }, boss.token)
  })

  it('shares templates within an organisation: members read them, admins add them, every part checked', async () => {
    const org = (await s.call('POST', 'orgs', { name: 'Acme' }, cat.token)).body.id
    expect((await s.call('GET', `orgs/${org}/templates`, undefined, boss.token)).status).toBeGreaterThanOrEqual(403)
    expect((await s.call('POST', `orgs/${org}/templates`, { name: 'Bad', columns: ['Only one'] }, cat.token)).status).toBe(400)
    const t = (await s.call('POST', `orgs/${org}/templates`, { name: ' Our sprint ', columns: ['Backlog', 'Doing', 'Done', ''], fields: [{ name: 'Kind', type: 'select', options: [{ name: 'Bug', color: 99 }] }, { name: 'x', type: 'script' }], examples: [{ t: 'Fix login', c: 7 }], mode: 'team', view: 'evil' }, cat.token))
    expect(t.status).toBe(201)
    expect(t.body).toMatchObject({ name: 'Our sprint', columns: ['Backlog', 'Doing', 'Done'], mode: 'team', examples: [{ t: 'Fix login', c: 2 }] })
    expect(t.body.fields).toEqual([{ name: 'Kind', type: 'select', options: [{ id: 'o0', name: 'Bug', color: 3 }] }]); expect(t.body.view).toBeUndefined()
    expect((await s.call('GET', `orgs/${org}/templates`, undefined, cat.token)).body.map((x: any) => x.name)).toEqual(['Our sprint'])
    expect((await s.call('DELETE', `orgs/${org}/templates/${t.body.id}`, undefined, cat.token)).status).toBe(200)
    expect((await s.call('GET', `orgs/${org}/templates`, undefined, cat.token)).body).toEqual([])
  })

  it('keeps a photo, checks it really is one, and shows it only to people signed in', async () => {
    const up = async (body: Buffer, t = cat.token) => { const r = await fetch(`http://localhost:${s.port}/api/me/photo`, { method: 'POST', headers: { authorization: `Bearer ${t}`, 'content-type': 'image/png' }, body: new Uint8Array(body) }); return { status: r.status, body: await r.json().catch(() => null) } }
    expect((await up(Buffer.from('<html><script>alert(1)</script></html>'))).status).toBe(400)
    expect((await up(Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]))).status).toBe(413)
    const ok = await up(PNG); expect(ok.status).toBe(201); expect(ok.body.photo).toMatch(/^[0-9a-f]{12}\.png$/)
    expect((await s.call('GET', 'me', undefined, cat.token)).body.user.photo).toBe(ok.body.photo)
    const seen = await fetch(`http://localhost:${s.port}/api/photos/${cat.id}`, { headers: { authorization: `Bearer ${boss.token}` } })
    expect(seen.status).toBe(200); expect(seen.headers.get('content-type')).toBe('image/png'); expect(seen.headers.get('x-content-type-options')).toBe('nosniff')
    expect((await fetch(`http://localhost:${s.port}/api/photos/${cat.id}`)).status).toBe(401)
    expect((await s.call('DELETE', 'me/photo', undefined, cat.token)).body.photo).toBeNull()
    expect((await fetch(`http://localhost:${s.port}/api/photos/${cat.id}`, { headers: { authorization: `Bearer ${boss.token}` } })).status).toBe(404)
  })
})
