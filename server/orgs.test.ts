import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { makers } from './db.test'
import { serve } from './testing'
import { totp } from './auth'

describe.each(makers)('companies, on %s', (_n, make) => {
  let s: Awaited<ReturnType<typeof serve>>, P: Record<string, { token: string; id: string; email: string }>, acme = '', rival = ''
  const as = (who: string, m: string, p: string, b?: unknown) => s.call(m, p, b, P[who].token)
  beforeAll(async () => {
    s = await serve(await make()); P = {}
    for (const n of ['Ada', 'Ben', 'Cat', 'Dan', 'Eve']) P[n] = await s.join(n)
    acme = (await as('Ada', 'POST', 'orgs', { name: 'Acme' })).body.id; rival = (await as('Eve', 'POST', 'orgs', { name: 'Rival' })).body.id
    for (const [n, role] of [['Ben', 'member'], ['Cat', 'guest']]) { const i = await as('Ada', 'POST', `orgs/${acme}/invites`, { role }); await as(n, 'POST', 'orgs/join', { token: i.body.invites[0].link.split('#team-')[1] }) }
    await as('Ada', 'POST', 'spaces', { id: 'acme-plans', name: 'Plans', org: acme })
  }, 60000)
  afterAll(() => s.close())

  it('an outsider gets the same answer as if it didn’t exist, everywhere', async () => {
    const tries: [string, string, unknown?][] = [['GET', ''], ['PATCH', '', { name: 'x' }], ['DELETE', '', { name: 'Acme' }], ['GET', '/people'], ['POST', '/invites', { role: 'member' }], ['PATCH', `/people/${P.Ben.id}`, { role: 'owner' }], ['DELETE', `/people/${P.Ben.id}`], ['POST', `/people/${P.Ben.id}/reset-link`], ['POST', `/people/${P.Ben.id}/sign-out`], ['GET', '/teams'], ['POST', '/teams', { name: 'x' }], ['GET', '/spaces'], ['POST', '/spaces/acme-plans/join'], ['GET', '/audit'], ['GET', '/audit?as=csv']]
    for (const [m, p, b] of tries) expect([m, p, (await as('Eve', m, `orgs/${acme}${p}`, b)).status]).toEqual([m, p, 404])
    for (const [m, p, b] of [['GET', ''], ['PATCH', '', { orgRole: 'editor' }], ['DELETE', ''], ['GET', '/members'], ['POST', '/members', { user: P.Eve.id, role: 'owner' }], ['POST', '/invites', {}], ['POST', '/teams', {}], ['GET', '/history/x']] as [string, string, unknown?][]) expect([p, (await as('Eve', m, `spaces/acme-plans${p}`, b)).status]).toEqual([p, 404])
    expect((await as('Eve', 'POST', 'spaces', { id: 'x-in-acme', name: 'x', org: acme })).status).toBe(403); expect((await as('Eve', 'POST', 'spaces', { id: 'acme-plans', name: 'mine' })).status).toBe(409)
  })
  it('can’t reach across by mixing ids from two companies', async () => {
    const t = (await as('Ada', 'POST', `orgs/${acme}/teams`, { name: 'Secret' })).body.id
    expect((await as('Eve', 'PATCH', `orgs/${rival}/teams/${t}`, { name: 'Mine' })).status).toBe(404); expect((await as('Eve', 'POST', `orgs/${rival}/teams/${t}/people`, { user: P.Eve.id })).status).toBe(404)
    expect((await as('Eve', 'PATCH', `orgs/${rival}/people/${P.Ben.id}`, { role: 'guest' })).status).toBe(404); expect((await as('Eve', 'POST', `orgs/${rival}/spaces/acme-plans/join`)).status).toBe(404)
    await as('Eve', 'POST', 'spaces', { id: 'rival-space', name: 'R', org: rival }); expect((await as('Eve', 'POST', 'spaces/rival-space/teams', { team: t, role: 'owner' })).status).toBe(404); expect((await as('Eve', 'POST', 'spaces/rival-space/members', { user: P.Ben.id, role: 'editor' })).status).toBe(404)
  })
  it('people see only what they’ve been given, by name, by team, or with everyone', async () => {
    const role = async (w: string) => (await as(w, 'GET', 'spaces/acme-plans')).body.role ?? null
    expect([await role('Ada'), await role('Ben'), await role('Cat')]).toEqual(['owner', null, null])
    const t = (await as('Ada', 'POST', `orgs/${acme}/teams`, { name: 'Design' })).body.id; await as('Ada', 'POST', `orgs/${acme}/teams/${t}/people`, { user: P.Ben.id }); await as('Ada', 'POST', 'spaces/acme-plans/teams', { team: t, role: 'viewer' }); expect(await role('Ben')).toBe('viewer')
    await as('Ada', 'PATCH', 'spaces/acme-plans', { orgRole: 'editor' }); expect([await role('Ben'), await role('Cat')]).toEqual(['editor', null]) // open to all isn't open to guests
    await as('Ada', 'PATCH', 'spaces/acme-plans', { orgRole: null }); await as('Ada', 'POST', `orgs/${acme}/teams/${t}/people`, { user: P.Ben.id, in: false }); expect(await role('Ben')).toBe(null)
    expect((await as('Ada', 'POST', `orgs/${acme}/teams/${t}/people`, { user: P.Cat.id })).body.error).toBe('guests-not-in-teams')
  })
  it('inviting an outsider to a space makes them a free guest; leaving takes everything', async () => {
    const i = await as('Ada', 'POST', 'spaces/acme-plans/invites', { role: 'editor' }); expect((await as('Dan', 'POST', 'invites/accept', { token: i.body.token })).body.role).toBe('editor')
    expect((await as('Dan', 'GET', 'orgs')).body).toMatchObject([{ id: acme, role: 'guest' }]); expect((await as('Dan', 'GET', `orgs/${acme}/people`)).status).toBe(403)
    await as('Ada', 'DELETE', `orgs/${acme}/people/${P.Dan.id}`); expect((await as('Dan', 'GET', 'spaces/acme-plans')).status).toBe(404); expect((await as('Dan', 'GET', 'orgs')).body).toEqual([])
  })
  it('nobody can raise themselves, and the last owner can’t vanish', async () => {
    expect((await as('Ben', 'PATCH', `orgs/${acme}/people/${P.Ben.id}`, { role: 'owner' })).status).toBe(403); await as('Ada', 'PATCH', `orgs/${acme}/people/${P.Ben.id}`, { role: 'admin' })
    expect((await as('Ben', 'PATCH', `orgs/${acme}/people/${P.Ben.id}`, { role: 'owner' })).status).toBe(403); expect((await as('Ben', 'DELETE', `orgs/${acme}/people/${P.Ada.id}`)).status).toBe(403); expect((await as('Ben', 'POST', `orgs/${acme}/people/${P.Ada.id}/reset-link`)).status).toBe(403)
    expect((await as('Ada', 'DELETE', `orgs/${acme}/people/${P.Ada.id}`)).body.error).toBe('last-owner'); expect((await as('Ada', 'PATCH', `orgs/${acme}/people/${P.Ada.id}`, { role: 'member' })).body.error).toBe('last-owner')
  })
  it('asking for two-step sign-in closes the doors until it’s on', async () => {
    await as('Ada', 'PATCH', 'spaces/acme-plans', { orgRole: 'viewer' }); expect((await as('Ada', 'PATCH', `orgs/${acme}`, { settings: { twoStep: true } })).body.error).toBe('set-up-yours-first'); const mine = (await as('Ada', 'POST', 'me/two-step/start')).body; await as('Ada', 'POST', 'me/two-step', { ticket: mine.ticket, code: totp(mine.key), current: 'a long password' }); await as('Ada', 'PATCH', `orgs/${acme}`, { settings: { twoStep: true } })
    expect((await as('Ben', 'GET', 'spaces/acme-plans')).status).toBe(404); expect((await as('Ben', 'GET', 'orgs')).body[0].needs).toBe('two-step')
    const st = (await as('Ben', 'POST', 'me/two-step/start')).body, on = await as('Ben', 'POST', 'me/two-step', { ticket: st.ticket, code: totp(st.key), current: 'a long password' }); expect(on.body.codes).toHaveLength(8)
    expect((await as('Ben', 'GET', 'spaces/acme-plans')).body.role).toBe('viewer')
    const l = await s.call('POST', 'auth/login', { email: P.Ben.email, password: 'a long password' }); expect(l.body.need).toBe('code'); expect(l.body.token).toBeUndefined()
    expect((await s.call('POST', 'auth/code', { ticket: l.body.ticket, code: '000000' })).body.error).toBe('wrong-code'); expect((await s.call('POST', 'auth/code', { ticket: l.body.ticket, code: on.body.codes[0] })).body.token).toBeTruthy()
    const again = await s.call('POST', 'auth/login', { email: P.Ben.email, password: 'a long password' }); expect((await s.call('POST', 'auth/code', { ticket: again.body.ticket, code: on.body.codes[0] })).body.error).toBe('wrong-code') // spare codes work once
    expect((await as('Ben', 'POST', 'me/two-step/off', { current: 'a long password' })).body.error).toBe('required-by-organisation')
  })
  it('writes down who did what, and only admins can read it', async () => {
    const log = (await as('Ada', 'GET', `orgs/${acme}/audit`)).body as { action: string; actor: string; id: string }[]
    for (const a of ['organisation.created', 'people.joined', 'team.created', 'space.team', 'people.removed', 'organisation.settings']) expect(log.map(x => x.action)).toContain(a)
    expect([...log.map(x => x.id)]).toEqual(log.map(x => x.id).sort().reverse()); expect((await as('Cat', 'GET', `orgs/${acme}/audit`)).status).toBe(403)
    await as('Ada', 'PATCH', `orgs/${acme}`, { name: '=HYPERLINK("http://bad")' }); expect((await as('Ada', 'GET', `orgs/${acme}/audit?as=csv`)).body).toContain('time,who'); await as('Ada', 'PATCH', `orgs/${acme}`, { name: 'Acme' })
  })
}, 90000)
