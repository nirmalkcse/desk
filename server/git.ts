/*
 * GitHub and GitLab tell Desk about branches, commits and pull requests. Anything that mentions a
 * card's key (APO-12) is shown on that card, and opening or merging a pull request can move it. Each
 * message is signed with a secret only the two sides know, so nobody else can move your cards.
 */
import crypto from 'node:crypto'
import { app, del, get, no, open, patch, post, Reply } from './api'
import { audit } from './audit'
import { secret, slow } from './auth'
import { HttpError } from './http'
import { change } from './hub'
import { need, orgOf } from './spaces'
import { around, byNumber, patchOf, rows } from './v1'
import type { CodeLink } from '../src/lib/types'

export interface News { link: CodeLink; /** Cards it's about. */ about: number[]; /** Of those, the ones it should move. */ moves: number[]; now: 'opened' | 'merged' | null }
/** Pure: card numbers mentioned in some text. */
export const keysIn = (text: string, key: string) => [...new Set([...String(text ?? '').slice(0, 20_000).matchAll(/(?<![A-Za-z0-9])([A-Za-z][A-Za-z0-9]{0,7})-(\d{1,7})(?![A-Za-z0-9])/g)].filter(m => m[1].toUpperCase() === key).map(m => Number(m[2])))]
const closing = (text: string, key: string) => keysIn([...String(text ?? '').slice(0, 20_000).matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|finish(?:e[sd])?)\b:?\s+((?:[A-Za-z][A-Za-z0-9]{0,7}-\d{1,7}(?:\s*(?:,|and|&)\s*)?)+)/gi)].map(m => m[1]).join(' '), key)
const cut = (s: unknown, n: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

/** Pure: what a message from GitHub or GitLab says, in the same words for both. */
export function newsIn(kind: 'github' | 'gitlab', event: string, b: any, key: string, now = Date.now()): News[] {
  const pr = (o: { id: string; title: string; body: string; branch: string; url: string; state: string; by: string; now: News['now'] }): News[] => {
    const moves = [...new Set([...keysIn(`${o.title} ${o.branch}`, key), ...closing(o.body, key)])], about = [...new Set([...moves, ...keysIn(o.body, key)])]
    return about.length ? [{ link: { id: o.id, kind: 'pr', title: cut(o.title, 300), url: o.url, state: o.state, by: cut(o.by, 80), at: now }, about, moves, now: o.now }] : []
  }
  const pushed = (repo: string, ref: string, fresh: boolean, url: string, by: string, commits: { id: string; message: string; url: string; by: string }[]): News[] => {
    const branch = ref.replace(/^refs\/heads\//, ''), out: News[] = []; if (ref.startsWith('refs/tags/')) return out
    const on = keysIn(branch, key); if (fresh && on.length) out.push({ link: { id: `${repo}@${branch}`.slice(0, 200), kind: 'branch', title: cut(branch, 300), url: `${url}/${kind === 'github' ? 'tree' : '-/tree'}/${branch.split('/').map(encodeURIComponent).join('/')}`, state: 'open', by: cut(by, 80), at: now }, about: on, moves: [], now: null })
    for (const c of commits.slice(0, 50)) { const about = keysIn(c.message, key); if (about.length) out.push({ link: { id: String(c.id).slice(0, 64), kind: 'commit', title: cut(c.message.split('\n')[0], 300), url: c.url, state: '', by: cut(c.by, 80), at: now }, about, moves: [], now: null }) }
    return out
  }
  if (kind === 'github') {
    const repo = cut(b.repository?.full_name, 120)
    if (event === 'pull_request' && b.pull_request) { const p = b.pull_request, state = p.merged ? 'merged' : p.state === 'closed' ? 'closed' : p.draft ? 'draft' : 'open'; return pr({ id: `${repo}#${p.number}`, title: p.title ?? '', body: p.body ?? '', branch: p.head?.ref ?? '', url: p.html_url ?? '', state, by: p.user?.login ?? '', now: b.action === 'closed' ? (p.merged ? 'merged' : null) : ['opened', 'reopened', 'ready_for_review'].includes(b.action) && !p.draft ? 'opened' : null }) }
    if (event === 'push') return pushed(repo, String(b.ref ?? ''), !!b.created, b.repository?.html_url ?? '', b.pusher?.name ?? '', (b.commits ?? []).filter((c: any) => c.distinct !== false).map((c: any) => ({ id: c.id, message: String(c.message ?? ''), url: c.url, by: c.author?.username ?? c.author?.name ?? '' })))
  } else {
    const repo = cut(b.project?.path_with_namespace, 120)
    if (b.object_kind === 'merge_request' && b.object_attributes) { const o = b.object_attributes, draft = !!(o.draft ?? o.work_in_progress), state = o.state === 'merged' ? 'merged' : o.state === 'closed' ? 'closed' : draft ? 'draft' : 'open'; return pr({ id: `${repo}!${o.iid}`, title: o.title ?? '', body: o.description ?? '', branch: o.source_branch ?? '', url: o.url ?? '', state, by: b.user?.username ?? '', now: o.action === 'merge' ? 'merged' : !draft && (o.action === 'open' || o.action === 'reopen' || (o.action === 'update' && b.changes?.draft?.previous === true)) ? 'opened' : null }) }
    if (b.object_kind === 'push') return pushed(repo, String(b.ref ?? ''), /^0+$/.test(String(b.before ?? '')), b.project?.web_url ?? '', b.user_username ?? b.user_name ?? '', (b.commits ?? []).map((c: any) => ({ id: c.id, message: String(c.message ?? ''), url: c.url, by: c.author?.name ?? '' })))
  }
  return []
}
/** Pure: a card's links with this one added or brought up to date. A branch gives way to its pull request. */
export function linked(had: CodeLink[], l: CodeLink): CodeLink[] {
  const rest = had.filter(x => x.id !== l.id), commits = rest.filter(x => x.kind === 'commit').slice(-19)
  return [...rest.filter(x => x.kind !== 'commit').slice(-39), ...commits, l]
}
const lines = new Map<string, Promise<unknown>>()
/** One message at a time for each space, so two about the same card don't write over each other. */
const inTurn = <T,>(space: string, f: () => Promise<T>) => { const p = (lines.get(space) ?? Promise.resolve()).then(f, f); const q = p.catch(() => {}).then(() => { if (lines.get(space) === q) lines.delete(space) }); lines.set(space, q); return p }

async function raw(req: import('node:http').IncomingMessage, max = 5_000_000) { const parts: Buffer[] = []; let n = 0; for await (const c of req) { n += (c as Buffer).length; if (n > max) throw new HttpError(413, 'too-large'); parts.push(c as Buffer) } return Buffer.concat(parts) }
const same = (a: string, b: string) => { const x = crypto.createHash('sha256').update(a).digest(), y = crypto.createHash('sha256').update(b).digest(); return crypto.timingSafeEqual(x, y) }
open.post('in/:id', async a => {
  slow(`in:${a.params[0]}`, 600); const g = await app.db.get('SELECT * FROM gits WHERE id = ?', a.params[0]); if (!g) return no(404, 'not-found')
  const body = await raw(a.req), h = a.req.headers, ok = g.kind === 'github' ? same(String(h['x-hub-signature-256'] ?? ''), 'sha256=' + crypto.createHmac('sha256', g.secret).update(body).digest('hex')) : same(String(h['x-gitlab-token'] ?? ''), g.secret); if (!ok) return no(401, 'bad-signature')
  let b: any; try { b = JSON.parse(String(h['content-type'] ?? '').includes('urlencoded') ? new URLSearchParams(body.toString('utf8')).get('payload') ?? '' : body.toString('utf8')) } catch { return no(400, 'bad-json') }
  const repo = cut(b.repository?.full_name ?? b.project?.path_with_namespace, 120), event = String(h['x-github-event'] ?? ''), id = String(h['x-github-delivery'] ?? h['x-gitlab-event-uuid'] ?? crypto.randomUUID()).slice(0, 50)
  await app.db.run('UPDATE gits SET heard = ?, repo = COALESCE(?, repo) WHERE id = ?', Date.now(), repo || null, g.id)
  return inTurn(g.space_id, async () => {
    const x = await around(g.space_id); if (!x.key) return { cards: 0 }
    const changes = new Map<string, { k: string; id: string; set: Record<string, unknown> }>(), events = []
    for (const n of newsIn(g.kind, event, b, x.key)) for (const num of n.about.slice(0, 20)) {
      const c = await byNumber(g.space_id, num); if (!c) continue
      const set = changes.get(c.id)?.set ?? { updatedAt: Date.now() }; set.links = linked((set.links ?? c.links ?? []) as CodeLink[], n.link)
      const to = n.now && n.moves.includes(num) ? (n.now === 'merged' ? g.merged : g.opened) : null, col = to && x.cols.find(y => y.id === to)
      if (col && c.columnId !== col.id && !(c.doneAt && n.now === 'opened')) { Object.assign(set, patchOf({ column: col.id }, x.cols as any, c)); events.push({ id: crypto.randomUUID(), at: Date.now(), kind: 'move', cardId: c.id, text: col.name }); if (col.done && !c.doneAt) events.push({ id: crypto.randomUUID(), at: Date.now(), kind: 'done', cardId: c.id, text: '' }) }
      changes.set(c.id, { k: 'cards', id: c.id, set })
    }
    if (changes.size) await change(g.space_id, null, `git-${id}`, [...changes.values()], events)
    return { cards: changes.size }
  })
})

get('spaces/:id/code', async a => { await need(a.params[0], a.me.id, 'editor'); return app.db.all('SELECT id, kind, opened, merged, heard, repo FROM gits WHERE space_id = ? ORDER BY created', a.params[0]) })
post('spaces/:id/code', async a => {
  const s = a.params[0], b = await a.body(); await need(s, a.me.id, 'owner'); slow(`git:${a.me.id}`, 20, 3600_000); const kind = b.kind === 'gitlab' ? 'gitlab' : 'github', id = secret(18), key = secret(24), cols = (await rows(s, 'columns')).sort((x, y) => x.order - y.order)
  if ((await app.db.all('SELECT id FROM gits WHERE space_id = ?', s)).length >= 20) no(409, 'too-many')
  // A sensible start: in review when it opens, done when it's merged.
  const opened = cols.find(c => /review|check|test/i.test(c.name))?.id ?? null, merged = cols.find(c => c.done)?.id ?? null
  await app.db.run('INSERT INTO gits (id, space_id, kind, secret, opened, merged, by_id, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, s, kind, key, opened, merged, a.me.id, Date.now()); await audit(a, await orgOf(s), 'space.connected', s, { kind }); return new Reply(201, { id, secret: key })
})
patch('spaces/:id/code/:git', async a => { const b = await a.body(); await need(a.params[0], a.me.id, 'owner'); const cols = new Set((await rows(a.params[0], 'columns')).map(c => c.id)); for (const f of ['opened', 'merged'] as const) if (f in b) { if (b[f] !== null && !cols.has(b[f])) no(400, 'bad-column'); await app.db.run(`UPDATE gits SET ${f} = ? WHERE id = ? AND space_id = ?`, b[f], a.params[1], a.params[0]) } })
del('spaces/:id/code/:git', async a => { await need(a.params[0], a.me.id, 'owner'); if (!await app.db.run('DELETE FROM gits WHERE id = ? AND space_id = ?', a.params[1], a.params[0])) no(404, 'not-found'); await audit(a, await orgOf(a.params[0]), 'space.disconnected', a.params[0]) })
