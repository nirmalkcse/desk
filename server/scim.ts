/*
 * SCIM 2.0 (RFC 7643, 7644): a company's directory (Okta, Entra, JumpCloud and others) makes accounts
 * when people join, closes them when they leave, and keeps teams in step. It can only touch people whose
 * addresses are at domains the organisation has proved it owns.
 */
import crypto from 'node:crypto'
import { app } from './api'
import { audit } from './audit'
import { sha } from './auth'
import { ownerOf, setOff } from './company'
import { bearer, clientIp, HttpError, log, readBody, tooMany, type Req, type Res } from './http'
import { recheck, removePerson } from './orgs'
import { reclaim } from './sso'

const USER = 'urn:ietf:params:scim:schemas:core:2.0:User', GROUP = 'urn:ietf:params:scim:schemas:core:2.0:Group', LIST = 'urn:ietf:params:scim:api:messages:2.0:ListResponse', ERR = 'urn:ietf:params:scim:api:messages:2.0:Error'
const bad = (status: number, why: string, type?: string): never => { throw Object.assign(new HttpError(status, why), { scim: type }) }
const yes = (v: unknown) => v === true || /^true$/i.test(String(v)) // some directories send "True"

interface Person { id: string; email: string; name: string; off: boolean; ext: string | null; created: number }
const people = (org: string, where = '', ...v: (string | number)[]) => app.db.all(`SELECT u.id, u.email, u.name, u.off_at, u.created, s.external FROM org_members m JOIN users u ON u.id = m.user_id LEFT JOIN scim_ids s ON s.org_id = m.org_id AND s.user_id = u.id WHERE m.org_id = ? ${where} ORDER BY u.created, u.id`, org, ...v).then(l => l.map(u => ({ id: u.id, email: u.email, name: u.name, off: !!u.off_at, ext: u.external, created: u.created }) as Person))
const one = async (org: string, id: string) => (await people(org, 'AND u.id = ?', id))[0] ?? bad(404, 'No such person')
const shown = (p: Person, base: string) => { const [first, ...rest] = p.name.split(' '); return { schemas: [USER], id: p.id, ...(p.ext ? { externalId: p.ext } : {}), userName: p.email, name: { formatted: p.name, givenName: first, familyName: rest.join(' ') }, displayName: p.name, active: !p.off, emails: [{ value: p.email, primary: true, type: 'work' }], meta: { resourceType: 'User', created: new Date(p.created).toISOString(), location: `${base}/Users/${p.id}` } } }
const nameFrom = (b: any) => String(b.displayName || b.name?.formatted || [b.name?.givenName, b.name?.familyName].filter(Boolean).join(' ') || '').trim().slice(0, 40)
const mailFrom = (b: any) => String(/@/.test(String(b.userName)) ? b.userName : (b.emails ?? []).find((e: any) => e.primary)?.value ?? b.emails?.[0]?.value ?? '').trim().toLowerCase()

/** Pure: the only filters directories really send: one thing equals another. */
export function filterOf(f: string): [string, string] | null { const m = /^\s*([\w.]+(?:\[[^\]]*\]\.\w+)?)\s+eq\s+"((?:[^"\\]|\\.)*)"\s*$/i.exec(f); return m ? [m[1].toLowerCase(), m[2].replace(/\\(.)/g, '$1')] : null }
/** Pure: a PATCH, whichever of the several ways it's written, as plain field changes. */
export function changesIn(b: any): { op: string; path: string; value: any }[] {
  const out: { op: string; path: string; value: any }[] = []
  for (const o of Array.isArray(b?.Operations) ? b.Operations.slice(0, 1000) : []) { const op = String(o.op ?? '').toLowerCase(); if (!o.path && o.value && typeof o.value === 'object' && !Array.isArray(o.value)) for (const [k, v] of Object.entries(o.value)) out.push({ op, path: k, value: v }); else out.push({ op, path: String(o.path ?? ''), value: o.value }) }
  return out
}

async function change(org: string, p: Person, w: { email?: string; name?: string; active?: boolean; ext?: string | null }, ip: string) {
  if (await ownerOf(p.email) !== org) bad(403, 'That address isn’t at a domain this organisation has proved it owns')
  if (w.email && w.email !== p.email) { if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(w.email)) bad(400, 'userName must be an email address', 'invalidValue'); if (await ownerOf(w.email) !== org) bad(400, 'That address isn’t at a proved domain', 'invalidValue'); if (await app.db.get('SELECT 1 AS x FROM users WHERE email = ?', w.email)) bad(409, 'That address is taken', 'uniqueness'); await app.db.run('UPDATE users SET email = ? WHERE id = ?', w.email, p.id) }
  if (w.name && w.name !== p.name) await app.db.run('UPDATE users SET name = ? WHERE id = ?', w.name, p.id)
  if (w.ext !== undefined) await app.db.run('INSERT INTO scim_ids (org_id, user_id, external) VALUES (?, ?, ?) ON CONFLICT (org_id, user_id) DO UPDATE SET external = excluded.external', org, p.id, w.ext ?? '')
  if (w.active !== undefined && w.active === p.off) {
    if (!w.active && (await app.db.get("SELECT role FROM org_members WHERE org_id = ? AND user_id = ?", org, p.id))?.role === 'owner' && (await app.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM org_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? AND m.role = 'owner' AND u.off_at IS NULL", org))!.n === 1) bad(409, 'The only owner can’t be closed')
    await setOff(p.id, !w.active); await audit({ ip, me: null }, org, w.active ? 'people.opened' : 'people.closed', p.id, { via: 'directory' }); await recheck(org, p.id)
  }
  return one(org, p.id)
}

interface Team { id: string; name: string; created: number }
const teams = (org: string, where = '', ...v: string[]) => app.db.all<Team>(`SELECT id, name, created FROM teams WHERE org_id = ? ${where} ORDER BY created, id`, org, ...v), team = async (org: string, id: string) => (await teams(org, 'AND id = ?', id))[0] ?? bad(404, 'No such group')
const members = (id: string) => app.db.all<{ id: string; name: string }>('SELECT u.id, u.name FROM team_members t JOIN users u ON u.id = t.user_id WHERE t.team_id = ?', id)
const group = async (t: Team, base: string, brief = false) => ({ schemas: [GROUP], id: t.id, displayName: t.name, ...(brief ? {} : { members: (await members(t.id)).map(m => ({ value: m.id, display: m.name, $ref: `${base}/Users/${m.id}` })) }), meta: { resourceType: 'Group', created: new Date(t.created).toISOString(), location: `${base}/Groups/${t.id}` } })
async function fill(org: string, t: string, ids: string[], how: 'add' | 'remove' | 'set') {
  if (how === 'set') await app.db.run('DELETE FROM team_members WHERE team_id = ?', t)
  for (const u of ids.slice(0, 5000)) if (how === 'remove') await app.db.run('DELETE FROM team_members WHERE team_id = ? AND user_id = ?', t, u); else if (await app.db.get("SELECT 1 AS x FROM org_members WHERE org_id = ? AND user_id = ? AND role <> 'guest'", org, u)) await app.db.run('INSERT INTO team_members (team_id, user_id) VALUES (?, ?) ON CONFLICT (team_id, user_id) DO NOTHING', t, u)
  await recheck(org)
}
const ids = (v: any) => (Array.isArray(v) ? v : v ? [v] : []).map((m: any) => String(m?.value ?? m)).filter(Boolean)

export async function scim(req: Req, res: Res, url: URL): Promise<boolean> {
  if (!url.pathname.startsWith('/scim/v2')) return false
  const send = (status: number, body?: unknown) => { res.writeHead(status, { 'content-type': 'application/scim+json', 'cache-control': 'no-store' }); res.end(body === undefined ? undefined : JSON.stringify(body)); return true }, fail = (status: number, detail: string, scimType?: string) => send(status, { schemas: [ERR], status: String(status), detail, ...(scimType ? { scimType } : {}) })
  const t = bearer(req), k = t?.startsWith('scim_') ? await app.db.get('SELECT org_id, used FROM scim_tokens WHERE hash = ?', sha(t)) : null; if (!k) return tooMany(`scim:${clientIp(req)}`, 60) ? fail(429, 'Slow down') : fail(401, 'A valid token is needed')
  if (tooMany(`scim:${k.org_id}`, 1500)) return fail(429, 'Slow down'); if (!k.used || Date.now() - k.used > 60_000) await app.db.run('UPDATE scim_tokens SET used = ? WHERE org_id = ?', Date.now(), k.org_id)
  const org = k.org_id as string, ip = clientIp(req), base = `${url.pathname.startsWith('/scim/v2') ? '' : ''}/scim/v2`, [, kind = '', id = ''] = /^\/scim\/v2\/?([A-Za-z]*)\/?([\w-]*)$/.exec(url.pathname) ?? [], m = req.method, q = (n: string) => url.searchParams.get(n) ?? ''
  const page = <T,>(all: T[]) => { const start = Math.max(1, Number(q('startIndex')) || 1), n = Math.min(200, Math.max(0, q('count') === '' ? 100 : Number(q('count')) || 0)); return { some: all.slice(start - 1, start - 1 + n), start, total: all.length } }, list = (x: { some: unknown[]; start: number; total: number }, r: unknown[]) => send(200, { schemas: [LIST], totalResults: x.total, startIndex: x.start, itemsPerPage: x.some.length, Resources: r })
  try {
    if (kind === 'ServiceProviderConfig') return send(200, { schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'], patch: { supported: true }, bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 }, filter: { supported: true, maxResults: 200 }, changePassword: { supported: false }, sort: { supported: false }, etag: { supported: false }, authenticationSchemes: [{ type: 'oauthbearertoken', name: 'Token', description: 'A token from your organisation’s page in Desk' }] })
    if (kind === 'ResourceTypes') return list({ some: [1, 2], start: 1, total: 2 }, [{ schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'], id: 'User', name: 'User', endpoint: '/Users', schema: USER }, { schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'], id: 'Group', name: 'Group', endpoint: '/Groups', schema: GROUP }])
    if (kind === 'Schemas') return list({ some: [1, 2], start: 1, total: 2 }, [{ id: USER, name: 'User', attributes: ['userName', 'displayName', 'active', 'externalId'].map(n => ({ name: n, type: n === 'active' ? 'boolean' : 'string', multiValued: false, required: n === 'userName', mutability: 'readWrite', returned: 'default', uniqueness: n === 'userName' ? 'server' : 'none' })) }, { id: GROUP, name: 'Group', attributes: [{ name: 'displayName', type: 'string', multiValued: false, required: true, mutability: 'readWrite', returned: 'default' }, { name: 'members', type: 'complex', multiValued: true, required: false, mutability: 'readWrite', returned: 'default' }] }])
    if (kind === 'Users') {
      if (m === 'GET' && !id) { const f = q('filter'), x = f ? filterOf(f) : null; if (f && !x) bad(400, 'That filter isn’t supported', 'invalidFilter'); const all = x ? ['username', 'emails.value', 'emails[type eq "work"].value'].includes(x[0]) ? await people(org, 'AND u.email = ?', x[1].toLowerCase()) : x[0] === 'externalid' ? await people(org, 'AND s.external = ?', x[1]) : x[0] === 'id' ? await people(org, 'AND u.id = ?', x[1]) : bad(400, 'That filter isn’t supported', 'invalidFilter') : await people(org); const p = page(all); return list(p, p.some.map(u => shown(u, base))) }
      if (m === 'POST' && !id) {
        const b = await readBody(req), email = mailFrom(b), name = nameFrom(b) || email.split('@')[0]; if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) bad(400, 'userName must be an email address', 'invalidValue'); if (await ownerOf(email) !== org) bad(400, 'That address isn’t at a domain this organisation has proved it owns', 'invalidValue')
        let u = await app.db.get('SELECT id, verified FROM users WHERE email = ?', email); if (u && await app.db.get('SELECT 1 AS x FROM org_members WHERE org_id = ? AND user_id = ?', org, u.id)) bad(409, 'They’re already here', 'uniqueness')
        if (!u) { u = { id: crypto.randomUUID() }; await app.db.run("INSERT INTO users (id, email, name, color, pass, created, verified) VALUES (?, ?, ?, ?, 'none', ?, ?)", u.id, email, name, crypto.randomInt(8), Date.now(), Date.now()) }
        else if (!u.verified) { await reclaim(u.id); await app.db.run('UPDATE users SET verified = ?, name = ? WHERE id = ?', Date.now(), name, u.id) }
        await app.db.run("INSERT INTO org_members (org_id, user_id, role, joined) VALUES (?, ?, 'member', ?)", org, u.id, Date.now()); await audit({ ip, me: null }, org, 'people.joined', u.id, { via: 'directory' })
        return send(201, shown(await change(org, await one(org, u.id), { ext: b.externalId ? String(b.externalId).slice(0, 200) : undefined, active: 'active' in b ? yes(b.active) : undefined }, ip), base))
      }
      const p = await one(org, id)
      if (m === 'GET') return send(200, shown(p, base))
      if (m === 'PUT') { const b = await readBody(req); return send(200, shown(await change(org, p, { email: mailFrom(b) || undefined, name: nameFrom(b) || undefined, active: 'active' in b ? yes(b.active) : undefined, ext: 'externalId' in b ? String(b.externalId).slice(0, 200) : undefined }, ip), base)) }
      if (m === 'PATCH') {
        const w: Parameters<typeof change>[2] = {}, [first, ...rest] = p.name.split(' '); let given = first, family = rest.join(' '), parts = false
        for (const c of changesIn(await readBody(req))) { const f = c.path.toLowerCase(), v = c.value; if (f === 'active') w.active = c.op !== 'remove' && yes(v); else if (f === 'username' || f === 'emails[type eq "work"].value') { if (/@/.test(String(v))) w.email = String(v).trim().toLowerCase() } else if (f === 'displayname' || f === 'name.formatted') w.name = String(v ?? '').trim().slice(0, 40); else if (f === 'name.givenname') { given = String(v ?? ''); parts = true } else if (f === 'name.familyname') { family = String(v ?? ''); parts = true } else if (f === 'externalid') w.ext = String(v ?? '').slice(0, 200) }
        if (parts && !w.name) w.name = `${given} ${family}`.trim().slice(0, 40); return send(200, shown(await change(org, p, w, ip), base))
      }
      if (m === 'DELETE') { await change(org, p, { active: false }, ip); await removePerson(org, id); await audit({ ip, me: null }, org, 'people.removed', id, { via: 'directory' }); return send(204) }
    }
    if (kind === 'Groups') {
      if (m === 'GET' && !id) { const f = q('filter'), x = f ? filterOf(f) : null; if (f && (!x || !['displayname', 'id'].includes(x[0]))) bad(400, 'That filter isn’t supported', 'invalidFilter'); const all = x ? await teams(org, x[0] === 'id' ? 'AND id = ?' : 'AND LOWER(name) = LOWER(?)', x[1]) : await teams(org), p = page(all), brief = /members/i.test(q('excludedAttributes')); return list(p, await Promise.all(p.some.map(t => group(t, base, brief)))) }
      if (m === 'POST' && !id) { const b = await readBody(req, 2_000_000), name = String(b.displayName ?? '').trim().slice(0, 60); if (!name) bad(400, 'displayName is needed', 'invalidValue'); if ((await teams(org, 'AND LOWER(name) = LOWER(?)', name)).length) bad(409, 'There’s already one by that name', 'uniqueness'); const g = 't' + crypto.randomBytes(9).toString('hex'); await app.db.run('INSERT INTO teams (id, org_id, name, color, created) VALUES (?, ?, ?, ?, ?)', g, org, name, crypto.randomInt(8), Date.now()); await fill(org, g, ids(b.members), 'add'); await audit({ ip, me: null }, org, 'team.created', g, { name, via: 'directory' }); return send(201, await group(await team(org, g), base)) }
      const g = await team(org, id)
      if (m === 'GET') return send(200, await group(g, base))
      if (m === 'PUT' || m === 'PATCH') {
        const b = await readBody(req, 2_000_000), ops = m === 'PUT' ? [{ op: 'replace', path: 'displayName', value: b.displayName }, { op: 'replace', path: 'members', value: b.members ?? [] }] : changesIn(b)
        for (const c of ops) { const f = c.path.toLowerCase(), who = /^members\[value eq "([^"]+)"\]$/i.exec(c.path)?.[1]; if (f === 'displayname') { const n = String(c.value ?? '').trim().slice(0, 60); if (n) await app.db.run('UPDATE teams SET name = ? WHERE id = ?', n, id) } else if (who) await fill(org, id, [who], 'remove'); else if (f === 'members') await fill(org, id, ids(c.value), c.op === 'add' ? 'add' : c.op === 'remove' ? (c.value ? 'remove' : 'set') : 'set') }
        return send(200, await group(await team(org, id), base))
      }
      if (m === 'DELETE') { await app.db.run('DELETE FROM teams WHERE id = ?', id); await recheck(org); await audit({ ip, me: null }, org, 'team.deleted', id, { via: 'directory' }); return send(204) }
    }
    return fail(404, 'Not here')
  } catch (e) { if (e instanceof HttpError) return fail(e.status, e.code, (e as { scim?: string }).scim); log('scim', (e as Error).stack); return fail(500, 'Something went wrong here') }
}
