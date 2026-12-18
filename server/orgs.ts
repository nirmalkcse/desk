/* Organisations: people, teams, what's shared with whom, the rules, and the record of who did what. */
import crypto from 'node:crypto'
import { app, del, get, no, patch, post, Reply, type Ask } from './api'
import { audit } from './audit'
import { appUrl, secret, signOutFully, sha, slow, ticket } from './auth'
import { ORG_RANK, orgRole, orgsOf, safeEnough, settingsOf, type OrgRole, type Settings, type SharedTemplate } from './access'
import { canMail, mail } from './mail'
import { changed } from './spaces'

/** Outsiders can't tell whether an organisation exists. */
export async function needOrg(a: Ask, least: OrgRole): Promise<OrgRole> {
  const r = await orgRole(a.params[0], a.me.id)
  if (!r) return no(404, 'not-found')
  if (ORG_RANK[r] < ORG_RANK[least]) return no(403, 'forbidden')
  return r
}
export const recheck = async (org: string, user?: string) => { for (const s of await app.db.all<{ id: string }>('SELECT id FROM spaces WHERE org_id = ?', org)) changed.access(s.id, user) }
const nameOf = (v: unknown, n = 60) => { const s = String(v ?? '').trim().slice(0, n); if (!s) no(400, 'bad-name'); return s }
const isOrgRole = (r: unknown): r is OrgRole => typeof r === 'string' && Object.hasOwn(ORG_RANK, r)

post('orgs', async a => {
  slow(`org:${a.me.id}`, 5, 3600_000)
  const name = nameOf((await a.body()).name), id = 'o' + crypto.randomBytes(9).toString('hex')
  await app.db.tx(async q => {
    await q.run('INSERT INTO orgs (id, name, created) VALUES (?, ?, ?)', id, name, Date.now())
    await q.run("INSERT INTO org_members (org_id, user_id, role, joined) VALUES (?, ?, 'owner', ?)", id, a.me.id, Date.now())
  })
  await audit(a, id, 'organisation.created', id, { name })
  return new Reply(201, { id, name, role: 'owner' })
})
get('orgs', a => orgsOf(a.me.id))
get('orgs/:id', async a => {
  const role = await needOrg(a, 'guest'), id = a.params[0], o = await app.db.get('SELECT id, name, created, settings FROM orgs WHERE id = ?', id)
  const n = await app.db.get("SELECT (SELECT COUNT(*) FROM org_members WHERE org_id = ?) AS people, (SELECT COUNT(*) FROM org_members WHERE org_id = ? AND role = 'guest') AS guests, (SELECT COUNT(*) FROM teams WHERE org_id = ?) AS teams, (SELECT COUNT(*) FROM spaces WHERE org_id = ?) AS spaces", id, id, id, id)
  return { id, name: o!.name, created: o!.created, role, ...(ORG_RANK[role] >= 2 ? { settings: settingsOf(o!.settings) } : {}), ...n }
})
patch('orgs/:id', async a => {
  const role = await needOrg(a, 'admin'), id = a.params[0], b = await a.body()
  if (b.name !== undefined) { await app.db.run('UPDATE orgs SET name = ? WHERE id = ?', nameOf(b.name), id); await audit(a, id, 'organisation.renamed', id, { name: b.name }) }
  if (b.settings) {
    const was = settingsOf((await app.db.get('SELECT settings FROM orgs WHERE id = ?', id))!.settings), s: Settings = { ...was }
    for (const k of ['twoStep', 'ssoOnly', 'guests', 'hold'] as const) if (typeof b.settings[k] === 'boolean') s[k] = b.settings[k]
    if (['members', 'admins'].includes(b.settings.create)) s.create = b.settings.create
    if (Number.isInteger(b.settings.keepDays) && b.settings.keepDays >= 0 && b.settings.keepDays <= 3650) s.keepDays = b.settings.keepDays
    if ((!!s.ssoOnly !== !!was.ssoOnly || !!s.hold !== !!was.hold) && role !== 'owner') no(403, 'forbidden')
    if (s.twoStep && !was.twoStep && !await safeEnough(a.me.id, app.db)) no(409, 'set-up-yours-first') // or they'd lock themselves out
    await app.db.run('UPDATE orgs SET settings = ? WHERE id = ?', JSON.stringify(s), id)
    await audit(a, id, 'organisation.settings', id, Object.fromEntries(Object.entries(s).filter(([k, v]) => (was as Record<string, unknown>)[k] !== v)))
    await recheck(id)
  }
})
del('orgs/:id', async a => {
  await needOrg(a, 'owner')
  const id = a.params[0], o = await app.db.get('SELECT name, settings FROM orgs WHERE id = ?', id)
  if (settingsOf(o!.settings).hold) no(409, 'on-hold')
  if ((await a.body()).name !== o!.name) no(400, 'name-differs')
  // Spaces go back to the people in them rather than disappearing.
  await app.db.tx(async q => {
    await q.run('DELETE FROM space_teams WHERE space_id IN (SELECT id FROM spaces WHERE org_id = ?)', id)
    await q.run('UPDATE spaces SET org_id = NULL, org_role = NULL WHERE org_id = ?', id)
    await q.run('DELETE FROM orgs WHERE id = ?', id)
  })
  await audit(a, null, 'organisation.deleted', id, { name: o!.name })
})

// ---------- people ----------

get('orgs/:id/people', async a => {
  const role = await needOrg(a, 'member'), q = `%${a.q('q').toLowerCase()}%`, admin = ORG_RANK[role] >= 2
  const rows = await app.db.all(`SELECT u.id, u.name, u.color, u.email, m.role, m.joined, u.off_at, CASE WHEN u.totp IS NULL THEN 0 ELSE 1 END AS code, (SELECT COUNT(*) FROM passkeys p WHERE p.user_id = u.id) AS pk, (SELECT MAX(seen) FROM sessions s WHERE s.user_id = u.id) AS seen
    FROM org_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? AND (LOWER(u.name) LIKE ? OR LOWER(u.email) LIKE ?) ORDER BY LOWER(u.name), u.id LIMIT 200 OFFSET ?`, a.params[0], q, q, Math.max(0, Math.floor(Number(a.q('from')) || 0)))
  const by = new Map<string, string[]>()
  for (const t of await app.db.all<{ user_id: string; team_id: string }>('SELECT tm.user_id, tm.team_id FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE t.org_id = ?', a.params[0])) by.set(t.user_id, [...(by.get(t.user_id) ?? []), t.team_id])
  return rows.map(r => ({ id: r.id, name: r.name, color: r.color, email: r.email, role: r.role, teams: by.get(r.id) ?? [], ...(admin ? { joined: r.joined, seen: r.seen, off: !!r.off_at, twoStep: !!r.code || !!r.pk } : {}) }))
})
post('orgs/:id/invites', async a => {
  const mine = await needOrg(a, 'admin'), id = a.params[0], b = await a.body(), role = b.role
  if (!isOrgRole(role) || role === 'owner' || ORG_RANK[role] > ORG_RANK[mine]) return no(400, 'bad-role')
  const emails = [...new Set((Array.isArray(b.emails) ? b.emails : []).map((e: unknown) => String(e).trim().toLowerCase()).filter((e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)))].slice(0, 200) as string[]
  const org = (await app.db.get('SELECT name FROM orgs WHERE id = ?', id))!.name, out: { email: string | null; link: string; sent: boolean }[] = []
  for (const email of emails.length ? emails : [null]) {
    const t = secret(), link = `${appUrl(a)}/#team-${t}`
    await app.db.run('INSERT INTO org_invites (hash, org_id, role, email, created_by, created, expires) VALUES (?, ?, ?, ?, ?, ?, ?)', sha(t), id, role, email, a.me.id, Date.now(), Date.now() + 14 * 86400_000)
    const sent = !!email && canMail() && await mail(email, `${a.me.name} invited you to ${org} on Desk`, [`${a.me.name} would like you to join ${org} on Desk.`], { label: `Join ${org}`, href: link })
    out.push({ email, link, sent })
  }
  await audit(a, id, 'people.invited', null, { role, emails })
  return new Reply(201, { invites: out, days: 14 })
})
post('orgs/join', async a => {
  slow(`invite:${a.ip}`, 20)
  const h = sha(String((await a.body()).token ?? '')), i = await app.db.get('SELECT org_id, role, email, expires FROM org_invites WHERE hash = ?', h)
  if (!i || i.expires < Date.now() || (i.email && i.email !== a.me.email)) return no(404, 'invite-invalid')
  const had = await orgRole(i.org_id, a.me.id)
  if (!had) await app.db.run('INSERT INTO org_members (org_id, user_id, role, joined) VALUES (?, ?, ?, ?)', i.org_id, a.me.id, i.role, Date.now())
  else if (ORG_RANK[i.role as OrgRole] > ORG_RANK[had]) await app.db.run('UPDATE org_members SET role = ? WHERE org_id = ? AND user_id = ?', i.role, i.org_id, a.me.id)
  if (i.email) await app.db.run('DELETE FROM org_invites WHERE hash = ?', h)
  await audit(a, i.org_id, 'people.joined', a.me.id, { role: i.role }); await recheck(i.org_id, a.me.id)
  return (await orgsOf(a.me.id)).find(o => o.id === i.org_id)
})
const ownersOf = async (id: string) => (await app.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM org_members WHERE org_id = ? AND role = 'owner'", id))!.n
patch('orgs/:id/people/:user', async a => {
  const mine = await needOrg(a, 'admin'), [id, user] = a.params, next = (await a.body()).role, theirs = await orgRole(id, user)
  if (!theirs) return no(404, 'not-found')
  if (!isOrgRole(next) || ORG_RANK[next] > ORG_RANK[mine] || ORG_RANK[theirs] > ORG_RANK[mine]) return no(403, 'forbidden')
  if (theirs === 'owner' && next !== 'owner' && await ownersOf(id) === 1) no(409, 'last-owner')
  await app.db.run('UPDATE org_members SET role = ? WHERE org_id = ? AND user_id = ?', next, id, user)
  if (next === 'guest') await app.db.run('DELETE FROM team_members WHERE user_id = ? AND team_id IN (SELECT id FROM teams WHERE org_id = ?)', user, id)
  await audit(a, id, 'people.role', user, { from: theirs, to: next }); await recheck(id, user)
  return { ok: true }
})
/** Out of the organisation, and out of everything that came with it, at once. */
export async function removePerson(org: string, user: string) {
  await app.db.tx(async q => {
    await q.run('DELETE FROM members WHERE user_id = ? AND space_id IN (SELECT id FROM spaces WHERE org_id = ?)', user, org)
    await q.run('DELETE FROM team_members WHERE user_id = ? AND team_id IN (SELECT id FROM teams WHERE org_id = ?)', user, org)
    await q.run('DELETE FROM org_members WHERE org_id = ? AND user_id = ?', org, user)
  })
  await recheck(org, user)
}
const soleOwned = (user: string, org: string) => app.db.all<{ id: string }>("SELECT s.id FROM spaces s JOIN members m ON m.space_id = s.id AND m.user_id = ? AND m.role = 'owner' WHERE s.org_id = ? AND (SELECT COUNT(*) FROM members x WHERE x.space_id = s.id AND x.role = 'owner') = 1", user, org)
del('orgs/:id/people/:user', async a => {
  const [id, user] = a.params, mine = await needOrg(a, 'guest'), theirs = await orgRole(id, user), self = user === a.me.id
  if (!theirs) return no(404, 'not-found')
  if (!self && (ORG_RANK[mine] < 2 || ORG_RANK[theirs] > ORG_RANK[mine])) no(403, 'forbidden')
  if (theirs === 'owner' && await ownersOf(id) === 1) no(409, 'last-owner')
  // A space whose only owner is removed goes to whoever removed them, so nothing is orphaned.
  const alone = await soleOwned(user, id)
  if (self && alone.length) no(409, 'last-owner')
  for (const s of alone) await app.db.run("INSERT INTO members (space_id, user_id, role, joined) VALUES (?, ?, 'owner', ?) ON CONFLICT (space_id, user_id) DO UPDATE SET role = 'owner'", s.id, a.me.id, Date.now())
  await removePerson(id, user); await audit(a, id, self ? 'people.left' : 'people.removed', user)
  return { ok: true }
})
/** Someone's locked out and there's no email: an admin can hand them a link. Only for people in no other organisation. */
post('orgs/:id/people/:user/reset-link', async a => {
  const mine = await needOrg(a, 'admin'), [id, user] = a.params, theirs = await orgRole(id, user)
  if (!theirs || ORG_RANK[theirs] >= ORG_RANK[mine]) return no(403, 'forbidden')
  if ((await app.db.all('SELECT org_id FROM org_members WHERE user_id = ?', user)).length > 1) no(403, 'in-other-organisations')
  // The link opens the whole account. Fine if the organisation owns the address, or there's nothing in it but the organisation's.
  const u = await app.db.get('SELECT email FROM users WHERE id = ?', user), own = await app.db.get('SELECT 1 AS x FROM org_domains WHERE domain = ? AND org_id = ? AND verified IS NOT NULL', String(u!.email).split('@').at(-1)!, id)
  if (!own && await app.db.get('SELECT 1 AS x FROM members m JOIN spaces s ON s.id = m.space_id WHERE m.user_id = ? AND (s.org_id IS NULL OR s.org_id <> ?) LIMIT 1', user, id)) no(403, 'has-own-spaces')
  await audit(a, id, 'people.reset-link', user)
  return { link: `${appUrl(a)}/#reset-${await ticket('reset', 60 * 24, user)}`, hours: 24 }
})
post('orgs/:id/people/:user/sign-out', async a => {
  const mine = await needOrg(a, 'admin'), [id, user] = a.params, theirs = await orgRole(id, user)
  if (!theirs || ORG_RANK[theirs] > ORG_RANK[mine]) return no(403, 'forbidden')
  await signOutFully(user); await audit(a, id, 'people.signed-out', user)
  return { ok: true }
})

// ---------- teams ----------

get('orgs/:id/teams', async a => { await needOrg(a, 'member'); return app.db.all('SELECT t.id, t.name, t.color, (SELECT COUNT(*) FROM team_members m WHERE m.team_id = t.id) AS people, (SELECT COUNT(*) FROM space_teams s WHERE s.team_id = t.id) AS spaces FROM teams t WHERE t.org_id = ? ORDER BY LOWER(t.name)', a.params[0]) })
post('orgs/:id/teams', async a => {
  await needOrg(a, 'admin')
  const b = await a.body(), id = 't' + crypto.randomBytes(9).toString('hex'), name = nameOf(b.name), color = Number.isInteger(b.color) ? Math.abs(b.color) % 8 : 5
  await app.db.run('INSERT INTO teams (id, org_id, name, color, created) VALUES (?, ?, ?, ?, ?)', id, a.params[0], name, color, Date.now())
  await audit(a, a.params[0], 'team.created', id, { name })
  return new Reply(201, { id, name, color, people: 0, spaces: 0 })
})
const team = async (a: Ask) => { await needOrg(a, 'admin'); if (!await app.db.get('SELECT 1 AS x FROM teams WHERE id = ? AND org_id = ?', a.params[1], a.params[0])) no(404, 'not-found') }
const spacesOfTeam = async (t: string) => (await app.db.all<{ space_id: string }>('SELECT space_id FROM space_teams WHERE team_id = ?', t)).map(s => s.space_id)
patch('orgs/:id/teams/:team', async a => {
  await team(a); const b = await a.body()
  await app.db.run('UPDATE teams SET name = ?, color = COALESCE(?, color) WHERE id = ?', nameOf(b.name), Number.isInteger(b.color) ? Math.abs(b.color) % 8 : null, a.params[1]); await audit(a, a.params[0], 'team.renamed', a.params[1], { name: b.name })
})
del('orgs/:id/teams/:team', async a => { await team(a); const sp = await spacesOfTeam(a.params[1]); await app.db.run('DELETE FROM teams WHERE id = ?', a.params[1]); await audit(a, a.params[0], 'team.deleted', a.params[1]); sp.forEach(s => changed.access(s)) })
post('orgs/:id/teams/:team/people', async a => {
  await team(a)
  const b = await a.body(), user = String(b.user ?? ''), r = await orgRole(a.params[0], user)
  if (!r) no(404, 'not-found')
  if (b.in === false) await app.db.run('DELETE FROM team_members WHERE team_id = ? AND user_id = ?', a.params[1], user)
  else { if (r === 'guest') no(403, 'guests-not-in-teams'); await app.db.run('INSERT INTO team_members (team_id, user_id) VALUES (?, ?) ON CONFLICT (team_id, user_id) DO NOTHING', a.params[1], user) }
  await audit(a, a.params[0], b.in === false ? 'team.removed' : 'team.added', a.params[1], { user })
  for (const s of await spacesOfTeam(a.params[1])) changed.access(s, user)
})

// ---------- spaces and the record ----------

get('orgs/:id/spaces', async a => {
  const admin = ORG_RANK[await needOrg(a, 'member')] >= 2
  // Members see what's open to them. Admins see that a space exists and who owns it, not what's in it.
  const rows = await app.db.all(`SELECT s.id, s.name, s.created, s.org_role AS "orgRole", (SELECT COUNT(*) FROM members m WHERE m.space_id = s.id) AS people, (SELECT u.name FROM members m JOIN users u ON u.id = m.user_id WHERE m.space_id = s.id AND m.role = 'owner' ORDER BY m.joined LIMIT 1) AS owner, (SELECT COUNT(*) FROM members m WHERE m.space_id = s.id AND m.user_id = ?) AS mine
    FROM spaces s WHERE s.org_id = ? ${admin ? '' : 'AND s.org_role IS NOT NULL'} ORDER BY LOWER(s.name) LIMIT 1000`, a.me.id, a.params[0])
  return rows.map(({ mine, ...r }) => ({ ...r, in: !!mine }))
})
/** Put an open space on your own rail. An admin can enter a closed one, and that's written down. */
post('orgs/:id/spaces/:space/join', async a => {
  const role = await needOrg(a, 'member'), [id, sp] = a.params, s = await app.db.get('SELECT org_role, name FROM spaces WHERE id = ? AND org_id = ?', sp, id)
  const as = s?.org_role ?? (s && ORG_RANK[role] >= 2 ? 'owner' : null)
  if (!s || !as) return no(404, 'not-found')
  await app.db.run('INSERT INTO members (space_id, user_id, role, joined) VALUES (?, ?, ?, ?) ON CONFLICT (space_id, user_id) DO NOTHING', sp, a.me.id, as, Date.now())
  await audit(a, id, s.org_role ? 'space.joined' : 'space.admin-entered', sp, { role: as }); changed.access(sp, a.me.id)
  return { id: sp, name: s.name, role: as, org: id }
})
get('orgs/:id/audit', async a => {
  await needOrg(a, 'admin')
  const csv = a.q('as') === 'csv', who = a.q('who'), what = a.q('what'), before = a.q('before')
  const rows = await app.db.all(`SELECT id, at, actor, actor_name, action, target, detail, ip FROM audit WHERE org_id = ? ${before ? 'AND id < ?' : ''} ${who ? 'AND actor = ?' : ''} ${what ? 'AND action LIKE ?' : ''} ORDER BY id DESC LIMIT ${csv ? 100_000 : 100}`, ...[a.params[0], ...(before ? [before] : []), ...(who ? [who] : []), ...(what ? [`${what}%`] : [])])
  if (!csv) return rows.map(r => ({ ...r, detail: JSON.parse(r.detail) }))
  await audit(a, a.params[0], 'audit.exported')
  // A cell that starts like a formula is made harmless, so opening the file can't run anything.
  const cell = (v: unknown) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
  a.res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="desk-audit.csv"' })
  a.res.end(['time,who,id,action,target,detail,address', ...rows.map(r => [new Date(r.at).toISOString(), r.actor_name, r.actor, r.action, r.target, r.detail, r.ip].map(cell).join())].join('\n'))
  return undefined
})

// ---------- templates the organisation shares ----------
const str = (v: unknown, max: number) => String(v ?? '').replace(/[\0-\x1f]/g, ' ').trim().slice(0, max)
const TYPES = ['text', 'number', 'select', 'person', 'check', 'link', 'date']
/** A template as sent: kept only if every part is the shape and size it should be. */
export function cleanTemplate(b: any, by: string): SharedTemplate {
  const name = str(b?.name, 60); if (!name) no(400, 'bad-name')
  const columns = (Array.isArray(b?.columns) ? b.columns : []).map((c: unknown) => str(c, 40)).filter(Boolean).slice(0, 12); if (columns.length < 2) no(400, 'bad-columns')
  const fields = (Array.isArray(b?.fields) ? b.fields : []).slice(0, 10).filter((f: any) => str(f?.name, 40) && TYPES.includes(f?.type)).map((f: any) => ({
    name: str(f.name, 40), type: f.type, ...(f.unit ? { unit: str(f.unit, 12) } : {}),
    ...(Array.isArray(f.options) ? { options: f.options.slice(0, 20).map((o: any, i: number) => ({ id: str(o?.id, 12) || `o${i}`, name: str(o?.name, 40), color: Number.isInteger(o?.color) ? Math.abs(o.color) % 8 : i % 8 })).filter((o: any) => o.name) } : {}),
  }))
  const examples = (Array.isArray(b?.examples) ? b.examples : []).slice(0, 20).map((e: any) => ({ t: str(e?.t, 140), c: Math.min(columns.length - 1, Math.max(0, Number.isInteger(e?.c) ? e.c : 0)), ...(Number.isInteger(e?.d) && Math.abs(e.d) <= 365 ? { d: e.d } : {}) })).filter((e: any) => e.t)
  return { id: str(b?.id, 40) || crypto.randomUUID(), name, says: str(b?.says, 120), columns, fields, ...(b?.mode === 'team' ? { mode: 'team' as const } : {}), ...(['board', 'list', 'table', 'calendar', 'timeline'].includes(b?.view) ? { view: b.view } : {}), examples, by, at: Date.now() }
}
get('orgs/:id/templates', async a => { await needOrg(a, 'member'); return settingsOf((await app.db.get('SELECT settings FROM orgs WHERE id = ?', a.params[0]))?.settings).templates ?? [] })
post('orgs/:id/templates', async a => {
  await needOrg(a, 'admin'); const id = a.params[0], t = cleanTemplate(await a.body(), a.me.name)
  const s = settingsOf((await app.db.get('SELECT settings FROM orgs WHERE id = ?', id))!.settings), list = (s.templates ?? []).filter(x => x.id !== t.id)
  if (list.length >= 30) no(409, 'too-many')
  await app.db.run('UPDATE orgs SET settings = ? WHERE id = ?', JSON.stringify({ ...s, templates: [t, ...list] }), id)
  await audit(a, id, 'organisation.template-shared', t.id, { name: t.name }); return new Reply(201, t)
})
del('orgs/:id/templates/:tid', async a => {
  await needOrg(a, 'admin'); const id = a.params[0], s = settingsOf((await app.db.get('SELECT settings FROM orgs WHERE id = ?', id))!.settings)
  await app.db.run('UPDATE orgs SET settings = ? WHERE id = ?', JSON.stringify({ ...s, templates: (s.templates ?? []).filter(x => x.id !== a.params[1]) }), id)
  await audit(a, id, 'organisation.template-removed', a.params[1]); return { ok: true }
})
