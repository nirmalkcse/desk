/* Shared spaces: making them, inviting people, and who can see them. What's inside them is in hub.ts. */
import { app, del, get, no, patch, post, Reply } from './api'
import { audit } from './audit'
import { sha, secret, slow } from './auth'
import { orgRole, peopleIn, RANK, roleIn, settingsOf, type Role } from './access'
import { hasDoc } from './live'

export const SPACE_ID = /^[a-z0-9-]{6,48}$/
const INVITE_DAYS = 7
/** Set by the live part: someone's access may have changed. No person means everyone's. */
export const changed = { access: (_space: string, _user?: string) => {} }
const isRole = (r: unknown): r is Role => typeof r === 'string' && Object.hasOwn(RANK, r)

/** The role someone needs, or the same answer as if the space didn't exist. */
export async function need(space: string, user: string, least: Role): Promise<Role> {
  const r = SPACE_ID.test(space) ? await roleIn(space, user) : null
  if (!r) return no(404, 'not-found')
  if (RANK[r] < RANK[least]) return no(403, 'forbidden')
  return r
}
export const orgOf = async (space: string) => (await app.db.get<{ org_id: string | null }>('SELECT org_id FROM spaces WHERE id = ?', space))?.org_id ?? null
const rulesOf = async (org: string) => settingsOf((await app.db.get('SELECT settings FROM orgs WHERE id = ?', org))?.settings)

// Register a local space as shared; the creator becomes its owner.
post('spaces', async a => {
  const b = await a.body(), id = String(b.id ?? ''), name = String(b.name ?? '').trim().slice(0, 60) || 'Shared space', org = b.org ? String(b.org) : null
  if (!SPACE_ID.test(id)) no(400, 'bad-id')
  if (await app.db.get('SELECT 1 AS x FROM spaces WHERE id = ?', id)) { const r = await roleIn(id, a.me.id); return r ? { id, name, role: r } : no(409, 'taken') }
  // Something is already saved under this name but nobody owns it (a lost database, say): it isn't up for grabs.
  if (await hasDoc(`space-${id}`)) no(409, 'taken')
  if (org) { const r = await orgRole(org, a.me.id); if (!r || r === 'guest' || (r === 'member' && (await rulesOf(org)).create === 'admins')) no(403, 'forbidden') }
  await app.db.tx(async q => {
    await q.run('INSERT INTO spaces (id, name, created, org_id) VALUES (?, ?, ?, ?)', id, name, Date.now(), org)
    await q.run('INSERT INTO members (space_id, user_id, role, joined) VALUES (?, ?, ?, ?)', id, a.me.id, 'owner', Date.now())
  })
  await audit(a, org, 'space.shared', id, { name })
  return new Reply(201, { id, name, role: 'owner', org })
})
get('spaces/:id', async a => {
  const id = a.params[0], role = await need(id, a.me.id, 'viewer'), s = await app.db.get('SELECT id, name, org_id AS org, org_role AS "orgRole" FROM spaces WHERE id = ?', id)
  return { ...s, role, teams: await app.db.all('SELECT t.id, t.name, t.color, st.role, (SELECT COUNT(*) FROM team_members m WHERE m.team_id = t.id) AS people FROM space_teams st JOIN teams t ON t.id = st.team_id WHERE st.space_id = ?', id) }
})
patch('spaces/:id', async a => {
  const id = a.params[0], b = await a.body()
  await need(id, a.me.id, 'owner')
  const org = await orgOf(id)
  if ('org' in b && (b.org ?? null) !== org) {
    const to = b.org ? String(b.org) : null
    if (to) { const r = await orgRole(to, a.me.id); if (!r || r === 'guest') no(403, 'forbidden') }
    if (org && !['owner', 'admin'].includes(await orgRole(org, a.me.id) ?? '')) no(403, 'forbidden') // taking work out of an organisation is an admin's call
    await app.db.tx(async q => {
      await q.run('UPDATE spaces SET org_id = ?, org_role = NULL WHERE id = ?', to, id)
      await q.run('DELETE FROM space_teams WHERE space_id = ?', id)
      // People already in it who aren't in the organisation come along as guests.
      if (to) for (const m of await q.all('SELECT user_id FROM members WHERE space_id = ?', id)) await q.run("INSERT INTO org_members (org_id, user_id, role, joined) VALUES (?, ?, 'guest', ?) ON CONFLICT (org_id, user_id) DO NOTHING", to, m.user_id, Date.now())
    })
    await audit(a, to ?? org, 'space.moved', id, { from: org, to })
  }
  if ('orgRole' in b) {
    if (b.orgRole !== null && !['editor', 'commenter', 'viewer'].includes(b.orgRole)) no(400, 'bad-role')
    const now = await orgOf(id); if (!now) no(400, 'no-organisation')
    await app.db.run('UPDATE spaces SET org_role = ? WHERE id = ?', b.orgRole, id); await audit(a, now, 'space.open-to-all', id, { role: b.orgRole })
  }
  changed.access(id)
})
del('spaces/:id', async a => {
  const id = a.params[0]
  await need(id, a.me.id, 'owner')
  const org = await orgOf(id), s = await app.db.get('SELECT name FROM spaces WHERE id = ?', id)
  if (org && (await rulesOf(org)).hold) no(409, 'on-hold')
  await app.db.run('DELETE FROM spaces WHERE id = ?', id); await audit(a, org, 'space.deleted', id, { name: s?.name }); changed.access(id)
})

get('spaces/:id/members', async a => { await need(a.params[0], a.me.id, 'viewer'); return peopleIn(a.params[0]) })
post('spaces/:id/members', async a => { // add someone from the organisation directly
  const id = a.params[0], mine = await need(id, a.me.id, 'editor'), b = await a.body(), org = await orgOf(id), role = b.role as Role
  if (!isRole(role) || RANK[role] > RANK[mine]) no(403, 'forbidden')
  if (!org || !await orgRole(org, String(b.user))) no(404, 'not-found')
  if (await app.db.get('SELECT 1 AS x FROM members WHERE space_id = ? AND user_id = ?', id, String(b.user))) no(409, 'already-in')
  await app.db.run('INSERT INTO members (space_id, user_id, role, joined) VALUES (?, ?, ?, ?)', id, String(b.user), role, Date.now())
  await audit(a, org, 'space.added', id, { user: b.user, role }); changed.access(id, String(b.user))
})
const owners = async (id: string) => (await app.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM members WHERE space_id = ? AND role = 'owner'", id))!.n
const direct = async (id: string, u: string): Promise<Role> => (await app.db.get<{ role: Role }>('SELECT role FROM members WHERE space_id = ? AND user_id = ?', id, u))?.role ?? no(404, 'not-found')
patch('spaces/:id/members/:user', async a => {
  const [id, user] = a.params, next = (await a.body()).role
  if (await need(id, a.me.id, 'viewer') !== 'owner' || !isRole(next)) return no(403, 'forbidden')
  if (await direct(id, user) === 'owner' && next !== 'owner' && await owners(id) === 1) no(409, 'last-owner')
  await app.db.run('UPDATE members SET role = ? WHERE space_id = ? AND user_id = ?', next, id, user)
  await audit(a, await orgOf(id), 'space.role', id, { user, role: next }); changed.access(id, user); return { ok: true }
})
del('spaces/:id/members/:user', async a => {
  const [id, user] = a.params, mine = await need(id, a.me.id, 'viewer'), theirs = await direct(id, user)
  if (user !== a.me.id && mine !== 'owner') no(403, 'forbidden')
  if (theirs === 'owner' && await owners(id) === 1) no(409, 'last-owner')
  await app.db.run('DELETE FROM members WHERE space_id = ? AND user_id = ?', id, user)
  await audit(a, await orgOf(id), user === a.me.id ? 'space.left' : 'space.removed', id, { user }); changed.access(id, user)
})
post('spaces/:id/teams', async a => {
  const id = a.params[0], b = await a.body(), team = String(b.team ?? '')
  await need(id, a.me.id, 'owner')
  const org = await orgOf(id)
  if (!org || !await app.db.get('SELECT 1 AS x FROM teams WHERE id = ? AND org_id = ?', team, org)) no(404, 'not-found')
  if (b.role === null) await app.db.run('DELETE FROM space_teams WHERE space_id = ? AND team_id = ?', id, team)
  else if (isRole(b.role)) await app.db.run('INSERT INTO space_teams (space_id, team_id, role) VALUES (?, ?, ?) ON CONFLICT (space_id, team_id) DO UPDATE SET role = excluded.role', id, team, b.role)
  else no(400, 'bad-role')
  await audit(a, org, 'space.team', id, { team, role: b.role }); changed.access(id)
})

post('spaces/:id/invites', async a => {
  const id = a.params[0], mine = await need(id, a.me.id, 'viewer'), asked = (await a.body()).role, want: Role = asked === 'viewer' || asked === 'commenter' ? asked : 'editor'
  if (RANK[mine] < RANK.editor || RANK[want] > RANK[mine]) no(403, 'forbidden')
  const org = await orgOf(id), t = secret()
  await app.db.run('INSERT INTO invites (hash, space_id, role, created_by, created, expires) VALUES (?, ?, ?, ?, ?, ?)', sha(t), id, want, a.me.id, Date.now(), Date.now() + INVITE_DAYS * 86400_000)
  await audit(a, org, 'space.invite', id, { role: want })
  return new Reply(201, { token: t, role: want, expiresInDays: INVITE_DAYS })
})
post('invites/accept', async a => {
  slow(`invite:${a.ip}`, 20)
  const inv = await app.db.get<{ space_id: string; role: Role; expires: number }>('SELECT space_id, role, expires FROM invites WHERE hash = ?', sha(String((await a.body()).token ?? '')))
  if (!inv || inv.expires < Date.now()) return no(404, 'invite-invalid')
  const id = inv.space_id, org = await orgOf(id)
  if (org && !await orgRole(org, a.me.id)) {
    if (!(await rulesOf(org)).guests) no(403, 'no-guests')
    await app.db.run("INSERT INTO org_members (org_id, user_id, role, joined) VALUES (?, ?, 'guest', ?)", org, a.me.id, Date.now())
  }
  const cur = await app.db.get<{ role: Role }>('SELECT role FROM members WHERE space_id = ? AND user_id = ?', id, a.me.id)
  if (!cur) await app.db.run('INSERT INTO members (space_id, user_id, role, joined) VALUES (?, ?, ?, ?)', id, a.me.id, inv.role, Date.now())
  else if (RANK[inv.role] > RANK[cur.role]) await app.db.run('UPDATE members SET role = ? WHERE space_id = ? AND user_id = ?', inv.role, id, a.me.id)
  await audit(a, org, 'space.joined', id, { role: inv.role }); changed.access(id, a.me.id)
  return { ...await app.db.get('SELECT id, name, org_id AS org FROM spaces WHERE id = ?', id), role: await roleIn(id, a.me.id) }
})
/** One card's whole history, however long ago. */
get('spaces/:id/history/:card', async a => {
  await need(a.params[0], a.me.id, 'viewer')
  return app.db.all('SELECT id, at, kind, card_id AS "cardId", text, by_id AS by FROM space_events WHERE space_id = ? AND card_id = ? ORDER BY at DESC LIMIT 500', a.params[0], a.params[1])
})
