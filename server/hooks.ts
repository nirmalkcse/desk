/*
 * Telling other tools what happened. Each message is signed, so whoever receives it can be sure it's
 * from this Desk, and tried again for a day if they don't answer. Slack and Teams get a sentence a
 * person would write; everyone else gets the whole thing as JSON.
 */
import crypto from 'node:crypto'
import { app, del, get, no, post, Reply } from './api'
import { audit } from './audit'
import { secret, slow } from './auth'
import { after, type Applied } from './hub'
import { need, orgOf } from './spaces'
import { outside } from './outside'
import { config } from './config'
import { log } from './http'
import type { User } from './api'

export const WHAT = ['card.created', 'card.finished', 'card.moved', 'card.assigned', 'card.changed', 'card.removed', 'comment.created', 'decision.made'] as const
type What = (typeof WHAT)[number]
export interface Told { event: What; space: { id: string; name: string }; by: { id: string; name: string } | null; card?: Record<string, unknown>; comment?: { text: string }; decision?: { name: string; why?: string }; column?: string; changed?: string[]; at: string; url: string }
const link = (space: string) => `${config.url || 'http://localhost:8787'}/#s-${space}`

/** Pure: what one saved change amounts to, in words other tools can act on. */
export function happened(c: Applied, ctx: { space: { id: string; name: string }; by: User | null; column: (id: unknown) => string }): Told[] {
  const base = { space: ctx.space, by: ctx.by ? { id: ctx.by.id, name: ctx.by.name } : null, at: new Date().toISOString(), url: link(ctx.space.id) }
  if (c.k === 'comments' && c.now && !c.was) return [{ ...base, event: 'comment.created', comment: { text: String(c.now.text) }, card: { id: c.now.card } }]
  if (c.k === 'things' && c.now && !c.was && c.now.type === 'decision') return [{ ...base, event: 'decision.made', decision: { name: String(c.now.name), why: (c.now.data as any)?.why } }]
  if (c.k !== 'cards') return []
  if (!c.now) return [{ ...base, event: 'card.removed', card: c.was! }]
  const card = { ...c.now }, out: Told[] = [], column = ctx.column(c.now.columnId)
  if (!c.was) return [{ ...base, event: 'card.created', card, column }]
  if (c.now.archivedAt && !c.was.archivedAt) return [{ ...base, event: 'card.removed', card }]
  if (c.now.doneAt && !c.was.doneAt) out.push({ ...base, event: 'card.finished', card, column }); else if (c.now.columnId !== c.was.columnId) out.push({ ...base, event: 'card.moved', card, column })
  if (c.now.assignee && c.now.assignee !== c.was.assignee) out.push({ ...base, event: 'card.assigned', card })
  const other = Object.keys(c.set ?? {}).filter(k => !['updatedAt', 'order', 'columnId', 'doneAt', 'assignee'].includes(k) && JSON.stringify(c.was![k] ?? null) !== JSON.stringify(c.now![k] ?? null)); if (other.length) out.push({ ...base, event: 'card.changed', card, changed: other })
  return out
}
/** Pure: the sentence for a chat. */
export function says(t: Told, who = ''): string {
  const by = t.by?.name ?? 'Someone', title = `“${String(t.card?.title ?? 'a card')}”`
  switch (t.event) { case 'card.created': return `${by} added ${title}`; case 'card.finished': return `${by} finished ${title}`; case 'card.moved': return `${by} moved ${title} to ${t.column}`; case 'card.assigned': return `${title} is with ${who || 'someone new'} now`; case 'card.removed': return `${by} put ${title} away`; case 'comment.created': return `${by}: ${t.comment!.text.slice(0, 300)}`; case 'decision.made': return `Decided: ${t.decision!.name}${t.decision!.why ? `. ${t.decision!.why}` : ''}`; default: return `${by} changed ${title}` }
}
const shape = (kind: string, t: Told, who: string) => { const s = says(t, who); return kind === 'slack' ? { text: `${s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!)}  <${t.url}|${t.space.name.replace(/[<>|&]/g, ' ')}>` } : kind === 'teams' ? { type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: { $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4', body: [{ type: 'TextBlock', text: s, wrap: true }, { type: 'TextBlock', text: t.space.name, isSubtle: true, size: 'Small' }], actions: [{ type: 'Action.OpenUrl', title: 'Open', url: t.url }] } }] } : t }

export const sign = (key: string, at: number, body: string) => `t=${at},v1=${crypto.createHmac('sha256', key).update(`${at}.${body}`).digest('hex')}`
after.push((space, by, changes) => void (async () => {
  const hooks = await app.db.all('SELECT * FROM hooks WHERE space_id = ? AND off_at IS NULL', space); if (!hooks.length) return
  const s = await app.db.get('SELECT id, name FROM spaces WHERE id = ?', space), cols = new Map((await app.db.all<{ id: string; data: string }>("SELECT id, data FROM space_rows WHERE space_id = ? AND kind = 'columns'", space)).map(c => [c.id, JSON.parse(c.data).name as string]))
  for (const t of changes.slice(0, 200).flatMap(c => happened(c, { space: s as any, by, column: id => cols.get(String(id)) ?? '' }))) {
    if (t.comment && t.card) { const c = await app.db.get("SELECT data FROM space_rows WHERE space_id = ? AND kind = 'cards' AND id = ?", space, String(t.card.id)); if (c) t.card = JSON.parse(c.data) }
    const who = t.event === 'card.assigned' ? (await app.db.get<{ name: string }>('SELECT name FROM users WHERE id = ?', String(t.card!.assignee)))?.name ?? '' : ''
    for (const h of hooks) if ((JSON.parse(h.events) as string[]).includes(t.event)) await app.db.run('INSERT INTO deliveries (id, hook_id, at, next_at, event, body) VALUES (?, ?, ?, ?, ?, ?)', crypto.randomUUID(), h.id, Date.now(), Date.now(), t.event, JSON.stringify(shape(h.kind, t, who)))
  }
  void work()
})().catch(e => log('hooks', (e as Error).message)))

const WAITS = [0, 10, 60, 600, 3600, 6 * 3600, 18 * 3600].map(s => s * 1000)
const AT_ONCE = 8, EACH = 2, going = new Map<string, number>(); let crew = 0
/** Deliver what's due, several at once and at most two to any one place, so a slow one holds nobody else up. Several servers share the work: each message is taken by one. */
export async function work() { const all = []; while (crew < AT_ONCE) { crew++; all.push(one().finally(() => { crew-- })) } await Promise.all(all) }
async function one() {
  for (;;) {
    const now = Date.now(), full = [...going].filter(([, n]) => n >= EACH).map(([h]) => h), d = await app.db.get(`SELECT d.*, h.url, h.secret, h.kind, h.fails FROM deliveries d JOIN hooks h ON h.id = d.hook_id WHERE d.done IS NULL AND d.next_at <= ? AND h.off_at IS NULL ${full.length ? `AND d.hook_id NOT IN (${full.map(() => '?').join(',')})` : ''} ORDER BY d.next_at LIMIT 1`, now, ...full); if (!d) return
    if (!await app.db.run('UPDATE deliveries SET next_at = ?, tries = tries + 1 WHERE id = ? AND next_at = ? AND done IS NULL', now + 60_000, d.id, d.next_at)) continue
    going.set(d.hook_id, (going.get(d.hook_id) ?? 0) + 1)
    try {
      let status = 0, why = ''
      try { const r = await outside(d.url, { method: 'POST', body: d.body, headers: { 'content-type': 'application/json', ...(d.kind === 'json' ? { 'desk-event': d.event, 'desk-delivery': d.id, 'desk-signature': sign(d.secret, Math.floor(now / 1000), d.body) } : {}) }, max: 100_000 }); status = r.status; if (status >= 300) why = r.text.slice(0, 200) } catch (e) { why = (e as Error).message.slice(0, 200) }
      const good = status >= 200 && status < 300, tries = d.tries + 1, over = !good && tries >= WAITS.length
      await app.db.run('UPDATE deliveries SET done = ?, status = ?, why = ?, next_at = ? WHERE id = ?', good || over ? Date.now() : null, status, why, Date.now() + (WAITS[tries] ?? 0), d.id)
      if (good) { if (d.fails) await app.db.run('UPDATE hooks SET fails = 0 WHERE id = ?', d.hook_id) }
      else if (over) await app.db.run('UPDATE hooks SET fails = fails + 1, off_at = CASE WHEN fails >= 9 THEN ? ELSE off_at END WHERE id = ?', Date.now(), d.hook_id) // ten messages nobody took in a day each: stop trying
    } finally { const n = (going.get(d.hook_id) ?? 1) - 1; if (n) going.set(d.hook_id, n); else going.delete(d.hook_id) }
  }
}
export function startHooks() { setInterval(() => void work().catch(() => {}), 15_000).unref(); setInterval(() => void app.db.run('DELETE FROM deliveries WHERE at < ?', Date.now() - 14 * 86400_000).catch(() => {}), 3600_000).unref() }

get('spaces/:id/hooks', async a => { await need(a.params[0], a.me.id, 'owner'); const out = []; for (const h of await app.db.all('SELECT id, kind, url, events, created, off_at FROM hooks WHERE space_id = ? ORDER BY created', a.params[0])) out.push({ id: h.id, kind: h.kind, url: h.kind === 'json' ? h.url : h.url.replace(/^(https?:\/\/[^/]+\/).*/, '$1…'), events: JSON.parse(h.events), off: !!h.off_at, recent: await app.db.all('SELECT at, event, status, why, done FROM deliveries WHERE hook_id = ? ORDER BY at DESC LIMIT 5', h.id) }); return out })
post('spaces/:id/hooks', async a => {
  const id = a.params[0], b = await a.body(); await need(id, a.me.id, 'owner'); slow(`hook:${a.me.id}`, 20, 3600_000)
  const kind = ['slack', 'teams', 'json'].includes(b.kind) ? b.kind : 'json', url = String(b.url ?? ''), events = (Array.isArray(b.events) ? b.events : []).filter((e: string) => (WHAT as readonly string[]).includes(e)); if (!/^https?:\/\/[^\s]+$/.test(url) || url.length > 1000) no(400, 'bad-address'); if (!events.length) no(400, 'nothing-to-tell')
  if ((await app.db.all('SELECT id FROM hooks WHERE space_id = ?', id)).length >= 20) no(409, 'too-many')
  const h = crypto.randomUUID(), key = `whsec_${secret(24)}`; await app.db.run('INSERT INTO hooks (id, space_id, kind, url, secret, events, by_id, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', h, id, kind, url, key, JSON.stringify(events), a.me.id, Date.now())
  await audit(a, await orgOf(id), 'space.connected', id, { kind, to: new URL(url).hostname }); return new Reply(201, { id: h, secret: key })
})
post('spaces/:id/hooks/:hook/test', async a => {
  await need(a.params[0], a.me.id, 'owner'); slow(`hooktest:${a.me.id}`, 10); const h = await app.db.get('SELECT * FROM hooks WHERE id = ? AND space_id = ?', a.params[1], a.params[0]); if (!h) return no(404, 'not-found')
  const s = await app.db.get('SELECT id, name FROM spaces WHERE id = ?', a.params[0]), body = JSON.stringify(shape(h.kind, { event: 'card.created', space: s as any, by: { id: a.me.id, name: a.me.name }, card: { title: 'A test from Desk' }, at: new Date().toISOString(), url: link(a.params[0]) }, ''))
  await app.db.run('UPDATE hooks SET off_at = NULL, fails = 0 WHERE id = ?', h.id)
  try { const r = await outside(h.url, { method: 'POST', body, headers: { 'content-type': 'application/json', ...(h.kind === 'json' ? { 'desk-event': 'test', 'desk-signature': sign(h.secret, Math.floor(Date.now() / 1000), body) } : {}) }, max: 100_000 }); return { ok: r.status < 300, status: r.status } } catch (e) { return { ok: false, why: (e as Error).message } }
})
del('spaces/:id/hooks/:hook', async a => { await need(a.params[0], a.me.id, 'owner'); if (!await app.db.run('DELETE FROM hooks WHERE id = ? AND space_id = ?', a.params[1], a.params[0])) no(404, 'not-found'); await audit(a, await orgOf(a.params[0]), 'space.disconnected', a.params[0]) })
