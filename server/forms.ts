/*
 * Requests from outside. A form has its own address anyone can open without an account. What they send
 * becomes a card in the space, and they get a private link that shows how it's going: received, being
 * worked on, or done. They never see anything else.
 */
import { app, no, open } from './api'
import { secret, sha, slow } from './auth'
import { change } from './hub'
import { notice } from './notices'
import crypto from 'node:crypto'

const formOf = async (id: string) => { const r = await app.db.get<{ space_id: string; data: string }>("SELECT space_id, data FROM space_rows WHERE kind = 'things' AND id = ? AND gone = 0", id), t = r && JSON.parse(r.data); return t?.type === 'form' && t.data?.open && !t.archivedAt ? { space: r!.space_id, form: t as { id: string; name: string; data: { intro?: string; columnId?: string | null; questions?: Q[]; askName?: boolean } } } : null }
interface Q { id: string; label: string; type: string; options?: string[]; need?: boolean; field?: string | null }
const pub = (q: Q) => ({ id: q.id, label: q.label, type: q.type, options: q.options, need: !!q.need })

open.get('forms/:id', async a => { const f = await formOf(a.params[0]); if (!f) return no(404, 'not-found'); return { name: f.form.name, intro: f.form.data.intro ?? '', questions: (f.form.data.questions ?? []).map(pub) } })
open.post('forms/:id', async a => {
  slow(`form:${a.ip}`, 12, 600_000); const f = await formOf(a.params[0]); if (!f) return no(404, 'not-found')
  const b = await a.body(), qs = f.form.data.questions ?? [], said = (q: Q) => String(b.answers?.[q.id] ?? '').trim().slice(0, 5000); if (b.website) return { token: secret() } // a field people can't see: only robots fill it in
  if (qs.some(q => q.need && !said(q))) no(400, 'missing')
  const now = Date.now(), id = crypto.randomUUID(), cols = (await app.db.all<{ data: string }>("SELECT data FROM space_rows WHERE space_id = ? AND kind = 'columns' AND gone = 0", f.space)).map(x => JSON.parse(x.data)).sort((x, y) => x.order - y.order), col = cols.find(c => c.id === f.form.data.columnId) ?? cols.find(c => !c.done); if (!col) return no(409, 'closed')
  const title = (said(qs[0]) || f.form.name).split('\n')[0].slice(0, 200), from = String(b.name ?? '').trim().slice(0, 80), notes = [from && `From ${from}`, ...qs.slice(1).filter(q => said(q) && !q.field).map(q => `${q.label}\n${said(q)}`)].filter(Boolean).join('\n\n')
  const set: Record<string, unknown> = { id, spaceId: f.space, columnId: col.id, title, notes, due: null, time: null, labels: [], checklist: [], order: -now, createdAt: now, updatedAt: now, doneAt: null, archivedAt: null }
  for (const q of qs) if (q.field && said(q)) { if (q.field === 'due' && /^\d{4}-\d\d-\d\d$/.test(said(q))) set.due = said(q); else if (/^f:[\w-]+$/.test(q.field)) set[q.field] = q.type === 'number' ? Number(said(q)) || null : said(q).slice(0, 2000) }
  await change(f.space, null, `form-${id}`, [{ k: 'cards', id, set }], [{ id: `form-${id}`, at: now, kind: 'create', cardId: id, text: f.form.name.slice(0, 100) }])
  const t = secret(); await app.db.run('INSERT INTO asks (hash, space_id, card_id, at) VALUES (?, ?, ?, ?)', sha(t), f.space, id, now)
  for (const o of await app.db.all("SELECT user_id FROM members WHERE space_id = ? AND role = 'owner'", f.space)) await notice(o.user_id, 'form', { by: from ? { id: '', name: from, color: 5, email: '' } : null, space: f.space, card: id, text: title })
  return { token: t }
})
/** How a request is going, for whoever sent it. */
open.get('asks/:token', async a => {
  slow(`ask:${a.ip}`, 60); const x = await app.db.get('SELECT space_id, card_id, at FROM asks WHERE hash = ?', sha(a.params[0])); if (!x) return no(404, 'not-found')
  const r = await app.db.get("SELECT gone, data FROM space_rows WHERE space_id = ? AND kind = 'cards' AND id = ?", x.space_id, x.card_id), c = r && !r.gone ? JSON.parse(r.data) : null; if (!c) return { title: null, state: 'closed', at: x.at }
  const first = (await app.db.all<{ data: string }>("SELECT data FROM space_rows WHERE space_id = ? AND kind = 'columns' AND gone = 0", x.space_id)).map(y => JSON.parse(y.data)).sort((p, q) => p.order - q.order)[0]
  return { title: c.title, at: x.at, state: c.doneAt ? 'done' : c.archivedAt ? 'closed' : c.columnId !== first?.id || c.assignee ? 'working' : 'received', due: c.doneAt || c.archivedAt ? null : c.due ?? null }
})
