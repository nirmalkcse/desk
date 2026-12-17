/*
 * The public API. The same things the app can do, for scripts and other tools, with a token you make in
 * your account. A token can only ever do what you can, and less if you choose: read only, or just some
 * spaces. Described for machines at /api/v1/openapi.json and for people in docs/api.md.
 */
import crypto from 'node:crypto'
import { app, del, get, no, post, Reply, type Ask, type User } from './api'
import { auditPerson } from './audit'
import { secret, sha } from './auth'
import { roleIn, spacesOf, RANK, type Role } from './access'
import { change } from './hub'
import { find } from './search'
import { bearer, clientIp, HttpError, json, readBody, tooMany, type Req, type Res } from './http'
import { readDoc } from './live'
import { markdown } from './docmd'

export interface Key { user: User; write: boolean; spaces: string[] | null; id: string }
export async function keyFor(t: string | null): Promise<Key | null> {
  if (!t?.startsWith('desk_')) return null
  const k = await app.db.get('SELECT k.*, u.email, u.name, u.color, u.off_at FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.hash = ?', sha(t)); if (!k || k.off_at || (k.expires && k.expires < Date.now())) return null
  if (!k.used || Date.now() - k.used > 60_000) await app.db.run('UPDATE api_keys SET used = ? WHERE id = ?', Date.now(), k.id)
  return { id: k.id, write: k.scope === 'write', spaces: k.spaces ? JSON.parse(k.spaces) : null, user: { id: k.user_id, email: k.email, name: k.name, color: k.color } }
}
get('me/keys', a => app.db.all('SELECT id, label AS name, scope, spaces, created, used, expires FROM api_keys WHERE user_id = ? ORDER BY created DESC', a.me.id).then(l => l.map(k => ({ ...k, spaces: k.spaces ? JSON.parse(k.spaces) : null }))))
post('me/keys', async a => {
  const b = await a.body(), name = String(b.name ?? '').trim().slice(0, 60); if (!name) no(400, 'bad-name'); if ((await app.db.all('SELECT id FROM api_keys WHERE user_id = ?', a.me.id)).length >= 50) no(409, 'too-many')
  const t = `desk_${secret(30)}`, id = crypto.randomUUID(), spaces = Array.isArray(b.spaces) && b.spaces.length ? b.spaces.map(String).slice(0, 50) : null, days = Number(b.days)
  await app.db.run('INSERT INTO api_keys (id, user_id, hash, label, scope, spaces, created, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, a.me.id, sha(t), name, b.write ? 'write' : 'read', spaces && JSON.stringify(spaces), Date.now(), days > 0 && days < 3660 ? Date.now() + days * 86400_000 : null)
  await auditPerson(a, 'token.made', { name, write: !!b.write }); return new Reply(201, { id, token: t }) // shown once, kept only as a hash
})
del('me/keys/:id', async a => { if (!await app.db.run('DELETE FROM api_keys WHERE id = ? AND user_id = ?', a.params[0], a.me.id)) no(404, 'not-found'); await auditPerson(a, 'token.removed') })

// ---------- what can be asked for ----------

export async function allowed(k: Key, space: string, least: Role): Promise<Role> {
  const r = !k.spaces || k.spaces.includes(space) ? await roleIn(space, k.user.id) : null; if (!r) return no(404, 'not-found')
  if (RANK[r] < RANK[least]) return no(403, 'forbidden')
  if (least !== 'viewer' && !k.write) return no(403, 'read-only-token')
  return r
}
export const rows = async (space: string, kind: string) => (await app.db.all<{ data: string; seq: number }>('SELECT data, seq FROM space_rows WHERE space_id = ? AND kind = ? AND gone = 0', space, kind)).map(r => JSON.parse(r.data) as Record<string, any>)
const iso = (n: unknown) => (typeof n === 'number' ? new Date(n).toISOString() : null)
/** Pure: a card the way other tools see it: names as well as ids, and real dates. */
export function shown(c: Record<string, any>, space: string, key: string | null, cols: Map<string, string>) {
  return { id: c.id, number: c.n ?? null, key: key && c.n ? `${key}-${c.n}` : null, space, title: c.title, notes: c.notes ?? '', column: c.columnId ? { id: c.columnId, name: cols.get(c.columnId) ?? '' } : null, due: c.due ?? null, start: c.start ?? null, assignee: c.assignee ?? null, priority: ['none', 'low', 'medium', 'high', 'urgent'][c.priority ?? 0], points: c.points ?? null, labels: c.labels ?? [], checklist: c.checklist ?? [], goal: c.goalId ?? null, waitsFor: c.blockedBy ?? [], repeat: c.repeat ?? null, links: c.links ?? [], fields: Object.fromEntries(Object.entries(c).filter(([f]) => f.startsWith('f:')).map(([f, v]) => [f.slice(2), v])), done: !!c.doneAt, doneAt: iso(c.doneAt), archived: !!c.archivedAt, createdAt: iso(c.createdAt), updatedAt: iso(c.updatedAt) }
}
export const around = async (space: string) => { const cols = (await rows(space, 'columns')).sort((a, b) => a.order - b.order), meta = (await rows(space, 'space'))[0] ?? {}; return { cols, names: new Map(cols.map(c => [c.id as string, c.name as string])), key: (meta.key as string) ?? null, meta } }
export const byNumber = async (space: string, n: number) => (await app.db.all<{ data: string }>("SELECT data FROM space_rows WHERE space_id = ? AND kind = 'cards' AND gone = 0 AND data LIKE ?", space, `%"n":${n}%`)).map(r => JSON.parse(r.data) as Record<string, any>).find(c => c.n === n) ?? null
export async function cardOf(k: Key, id: string, least: Role = 'viewer') {
  const m = /^([A-Za-z][A-Za-z0-9]{0,7})-(\d{1,7})$/.exec(id)
  if (!m) { // An id is only sure to be one of a kind inside a space: take the one this person can open.
    for (const r of await app.db.all<{ space_id: string; data: string }>("SELECT space_id, data FROM space_rows WHERE id = ? AND kind = 'cards' AND gone = 0 LIMIT 20", id)) if ((!k.spaces || k.spaces.includes(r.space_id)) && await roleIn(r.space_id, k.user.id)) { await allowed(k, r.space_id, least); return { space: r.space_id, card: JSON.parse(r.data) as Record<string, any> } }
    return no(404, 'not-found') }
  // A key means something only among the spaces this person can open.
  for (const s of await spacesOf(k.user.id)) { if (k.spaces && !k.spaces.includes(s.id)) continue; const meta = (await rows(s.id, 'space'))[0]; if (meta?.key !== m[1].toUpperCase()) continue; const card = await byNumber(s.id, Number(m[2])); if (card) { await allowed(k, s.id, least); return { space: s.id, card } } }
  return no(404, 'not-found')
}
const PRI: Record<string, number> = { none: 0, low: 1, medium: 2, high: 3, urgent: 4 }
/** Pure: what someone sent, as the changes Desk keeps. Throws with a name for what's wrong. */
export function patchOf(b: Record<string, any>, cols: { id: string; name: string; done: boolean }[], was: Record<string, any> | null, now = Date.now()): Record<string, unknown> {
  const set: Record<string, unknown> = {}, bad = (f: string): never => { throw new HttpError(400, `bad-${f}`) }
  if ('title' in b) set.title = typeof b.title === 'string' && b.title.trim() ? b.title.trim().slice(0, 500) : bad('title'); if ('notes' in b) set.notes = typeof b.notes === 'string' ? b.notes.slice(0, 100_000) : bad('notes')
  for (const f of ['due', 'start'] as const) if (f in b) set[f] = b[f] === null || /^\d{4}-\d\d-\d\d$/.test(b[f]) ? b[f] : bad(f)
  if ('priority' in b) set.priority = typeof b.priority === 'string' && b.priority in PRI ? PRI[b.priority] : bad('priority'); if ('points' in b) set.points = b.points === null || (Number.isFinite(b.points) && b.points >= 0) ? b.points : bad('points')
  if ('assignee' in b) set.assignee = b.assignee === null || typeof b.assignee === 'string' ? b.assignee : bad('assignee'); if ('goal' in b) set.goalId = b.goal; if ('waitsFor' in b) set.blockedBy = Array.isArray(b.waitsFor) ? b.waitsFor.map(String) : bad('waitsFor')
  for (const [f, v] of Object.entries(b.fields ?? {})) set[`f:${f}`] = v
  const col = 'column' in b ? cols.find(c => c.id === b.column || c.name.toLowerCase() === String(b.column).toLowerCase()) ?? bad('column') : 'done' in b ? cols.find(c => c.done === !!b.done) : undefined
  if (col) { set.columnId = col.id; set.doneAt = col.done ? was?.doneAt ?? now : null; if (was?.columnId !== col.id) set.order = -now }
  if ('archived' in b) set.archivedAt = b.archived ? now : null
  return set
}
const say = (kind: string, cardId: string, text = '') => ({ id: crypto.randomUUID(), at: Date.now(), kind, cardId, text })

type V = { k: Key; p: string[]; q: (n: string) => string; b: () => Promise<any>; req: Req; res: Res }
const R: { m: string; at: RegExp; path: string; run: (v: V) => unknown; about: string; write?: boolean }[] = []
const route = (m: string, path: string, about: string, run: (v: V) => unknown) => { R.push({ m, path, about, run, at: new RegExp(`^/api/v1/${path.replace(/\{\w+\}/g, '([^/]+)')}$`) }) }

route('GET', 'me', 'Who this token belongs to, and what it can do', v => ({ id: v.k.user.id, name: v.k.user.name, email: v.k.user.email, write: v.k.write, spaces: v.k.spaces }))
route('GET', 'spaces', 'Spaces you can open', async v => ({ spaces: (await spacesOf(v.k.user.id)).filter(s => !v.k.spaces || v.k.spaces.includes(s.id)).map(s => ({ id: s.id, name: s.name, role: s.role, organisation: s.org })) }))
route('GET', 'spaces/{space}', 'One space: its columns, fields, goals and people', async v => { const s = v.p[0], role = await allowed(v.k, s, 'viewer'), a = await around(s), { peopleIn } = await import('./access'); return { id: s, name: a.meta.name, key: a.key, role, columns: a.cols.map(c => ({ id: c.id, name: c.name, done: c.done })), fields: a.meta.fields ?? [], goals: (await rows(s, 'things')).filter(t => t.type === 'goal').map(t => ({ id: t.id, name: t.name, due: t.data?.due ?? null })), people: (await peopleIn(s)).map(p => ({ id: p.id, name: p.name, role: p.role })) } })
route('GET', 'spaces/{space}/cards', 'Cards, newest change first. Filter with column, assignee, done, q and since; page with cursor', async v => {
  const s = v.p[0]; await allowed(v.k, s, 'viewer'); const a = await around(s), limit = Math.min(200, Math.max(1, Number(v.q('limit')) || 50)), before = Number(v.q('cursor')) || Infinity, since = v.q('since') ? Date.parse(v.q('since')) : 0, q = v.q('q').toLowerCase(), col = v.q('column').toLowerCase(); if (Number.isNaN(since)) no(400, 'bad-since')
  const all = (await rows(s, 'cards')).filter(c => c.updatedAt < before && c.updatedAt >= since && (v.q('archived') === 'true' || !c.archivedAt) && (!col || c.columnId === v.q('column') || a.names.get(c.columnId)?.toLowerCase() === col) && (!v.q('assignee') || c.assignee === (v.q('assignee') === 'me' ? v.k.user.id : v.q('assignee'))) && (!v.q('done') || !!c.doneAt === (v.q('done') === 'true')) && (!q || `${c.title}\n${c.notes}`.toLowerCase().includes(q))).sort((x, y) => y.updatedAt - x.updatedAt)
  // Cards changed in the same instant stay on one page, so none are skipped between pages.
  let end = limit; while (end < all.length && all[end].updatedAt === all[end - 1].updatedAt) end++
  return { cards: all.slice(0, end).map(c => shown(c, s, a.key, a.names)), next: end < all.length ? String(all[end - 1].updatedAt) : null }
})
route('POST', 'spaces/{space}/cards', 'Add a card', async v => {
  const s = v.p[0]; await allowed(v.k, s, 'editor'); const a = await around(s), b = await v.b(), now = Date.now(), id = crypto.randomUUID(), col = a.cols.find(c => !c.done) ?? a.cols[0]; if (!col) no(409, 'no-columns'); if (!b.title) no(400, 'bad-title')
  const set = { id, spaceId: s, columnId: col!.id, title: '', notes: '', due: null, time: null, labels: [], checklist: [], order: -now, createdAt: now, updatedAt: now, doneAt: null, archivedAt: null, ...patchOf(b, a.cols as any, null) }
  const r = await change(s, v.k.user, '', [{ k: 'cards', id, set }], [say('create', id, a.names.get(String(set.columnId)) ?? '')]); return new Reply(201, shown(r!.changes[0].now!, s, a.key, a.names))
})
route('GET', 'cards/{card}', 'One card, by id or key (such as APO-12), with its comments', async v => { const x = await cardOf(v.k, v.p[0]), a = await around(x.space); return { ...shown(x.card, x.space, a.key, a.names), comments: (await rows(x.space, 'comments')).filter(c => c.card === x.card.id).sort((p, q) => p.at - q.at).map(c => ({ id: c.id, by: { id: c.by, name: c.name }, text: c.text, at: iso(c.at) })) } })
route('PATCH', 'cards/{card}', 'Change a card: title, notes, due, start, priority, points, assignee, column, done, goal, waitsFor, fields, archived', async v => {
  const x = await cardOf(v.k, v.p[0], 'editor'), a = await around(x.space), set = { ...patchOf(await v.b(), a.cols as any, x.card), updatedAt: Date.now() } as Record<string, unknown>, ev = []
  if (set.columnId && set.columnId !== x.card.columnId) ev.push(say('move', x.card.id, a.names.get(String(set.columnId)) ?? '')); if ('doneAt' in set && !!set.doneAt !== !!x.card.doneAt) ev.push(say(set.doneAt ? 'done' : 'reopen', x.card.id)); if ('due' in set && set.due !== x.card.due) ev.push(say('due', x.card.id, String(set.due ?? '')))
  if ('assignee' in set && set.assignee && !await roleIn(x.space, String(set.assignee))) no(400, 'bad-assignee')
  const r = await change(x.space, v.k.user, '', [{ k: 'cards', id: x.card.id, set }], ev); return shown(r!.changes[0]?.now ?? x.card, x.space, a.key, a.names)
})
route('POST', 'cards/{card}/comments', 'Comment on a card', async v => { const x = await cardOf(v.k, v.p[0], 'editor'), text = String((await v.b()).text ?? '').trim(); if (!text) no(400, 'bad-text'); const id = crypto.randomUUID(); await change(x.space, v.k.user, '', [{ k: 'comments', id, set: { id, card: x.card.id, text } }]); return new Reply(201, { id, text }) })
route('GET', 'spaces/{space}/documents', 'A space’s documents', async v => { await allowed(v.k, v.p[0], 'viewer'); return { documents: (await rows(v.p[0], 'things')).filter(t => t.type === 'doc' && !t.archivedAt).map(t => ({ id: t.id, title: t.name, updatedAt: iso(t.updatedAt) })) } })
route('GET', 'documents/{document}', 'A document as Markdown', async v => { const r = await app.db.get("SELECT space_id, data FROM space_rows WHERE kind = 'things' AND id = ? AND gone = 0", v.p[0]); if (!r) return no(404, 'not-found'); await allowed(v.k, r.space_id, 'viewer'); const t = JSON.parse(r.data), d = await readDoc(`doc-${v.p[0]}`); return { id: t.id, space: r.space_id, title: t.name, markdown: markdown(d.getXmlFragment('default')), updatedAt: iso(t.updatedAt) } })
route('GET', 'search', 'Find words in cards, comments and documents (q)', async v => ({ results: (await find(v.k.user.id, v.q('q'), 50)).filter(r => !v.k.spaces || v.k.spaces.includes(r.space)).map(r => ({ ...r, snip: r.snip.replace(/[⟦⟧]/g, '') })) }))

const ERR = { type: 'object', properties: { error: { type: 'string' } } }
const openapi = () => ({ openapi: '3.1.0', info: { title: 'Desk', version: '1', description: 'Make a token in your account, and send it as "Authorization: Bearer desk_…". 600 requests a minute.', license: { name: 'Apache-2.0' } }, servers: [{ url: '/api/v1' }], security: [{ token: [] }], components: { securitySchemes: { token: { type: 'http', scheme: 'bearer' } } }, paths: R.reduce<Record<string, any>>((o, r) => { (o['/' + r.path] ??= {})[r.m.toLowerCase()] = { summary: r.about, parameters: [...r.path.matchAll(/\{(\w+)\}/g)].map(m => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } })), ...(r.m === 'POST' || r.m === 'PATCH' ? { requestBody: { content: { 'application/json': { schema: { type: 'object' } } } } } : {}), responses: { 200: { description: 'Done' }, 400: { description: 'Something sent isn’t right', content: { 'application/json': { schema: ERR } } }, 401: { description: 'No token, or it has ended' }, 404: { description: 'Not there, or not yours' }, 429: { description: 'Too fast' } } }; return o }, {}) })

export async function v1(req: Req, res: Res, url: URL): Promise<boolean> {
  if (!url.pathname.startsWith('/api/v1/')) return false
  res.setHeader('access-control-allow-origin', '*'); res.setHeader('access-control-allow-headers', 'authorization, content-type'); res.setHeader('access-control-allow-methods', 'GET, POST, PATCH') // tokens, not cookies: safe from any page that has one
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return true }
  if (url.pathname === '/api/v1/openapi.json') { json(res, 200, openapi()); return true }
  const k = await keyFor(bearer(req)); if (!k) { if (tooMany(`key:${clientIp(req)}`, 60)) json(res, 429, { error: 'slow-down' }); else json(res, 401, { error: 'bad-token' }); return true }
  if (tooMany(`v1:${k.id}`, 600)) { res.setHeader('retry-after', '20'); json(res, 429, { error: 'slow-down' }); return true }
  for (const r of R) { const m = r.m === req.method && r.at.exec(url.pathname); if (!m) continue; const out = await r.run({ k, p: m.slice(1).map(decodeURIComponent), q: n => url.searchParams.get(n) ?? '', b: () => readBody(req, 500_000), req, res }); if (out instanceof Reply) json(res, out.status, out.body); else json(res, 200, out); return true }
  json(res, 404, { error: 'not-found' }); return true
}
export type { Ask }
