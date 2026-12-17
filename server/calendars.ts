/*
 * Calendars, both ways, with nothing to register and no keys to ask Google or Microsoft for. Out: a
 * private address any calendar can follow. In: the private address of a calendar you already have,
 * read every quarter of an hour, shown only to you.
 */
import crypto from 'node:crypto'
import ical, { expandRecurringEvent, type VEvent } from 'node-ical'
import { app, del, get, no, open, post, Reply } from './api'
import { secret, sha, slow } from './auth'
import { roleIn, spacesOf } from './access'
import { config } from './config'
import { log } from './http'
import { need } from './spaces'
import { outside } from './outside'
import { rows } from './v1'
import { ics, type Dated } from '../src/lib/ics'

get('me/feeds', a => app.db.all('SELECT f.space_id AS space, s.name, f.created FROM feeds f LEFT JOIN spaces s ON s.id = f.space_id WHERE f.user_id = ?', a.me.id))
/** A new address replaces the last one, so an old one that got out stops working. */
post('me/feeds', async a => {
  const b = await a.body(), space = b.space ? String(b.space) : null; if (space) await need(space, a.me.id, 'viewer')
  const t = secret(24); await app.db.run(`DELETE FROM feeds WHERE user_id = ? AND space_id ${space ? '= ?' : 'IS NULL'}`, a.me.id, ...(space ? [space] : [])); await app.db.run('INSERT INTO feeds (hash, user_id, space_id, created) VALUES (?, ?, ?, ?)', sha(t), a.me.id, space, Date.now()); return new Reply(201, { path: `cal/${t}.ics` })
})
del('me/feeds', async a => { const s = a.q('space'); await app.db.run(`DELETE FROM feeds WHERE user_id = ? AND space_id ${s ? '= ?' : 'IS NULL'}`, a.me.id, ...(s ? [s] : [])) })
open.get('cal/:file', async a => {
  slow(`cal:${a.ip}`, 120); const t = /^([\w-]{20,60})\.ics$/.exec(a.params[0])?.[1], f = t && await app.db.get('SELECT f.user_id, f.space_id, u.off_at FROM feeds f JOIN users u ON u.id = f.user_id WHERE f.hash = ?', sha(t)); if (!f || f.off_at) return no(404, 'not-found')
  const list: Dated[] = [], from = Date.now() - 120 * 86400_000, spaces = f.space_id ? (await roleIn(f.space_id, f.user_id) ? [{ id: f.space_id as string, name: '' }] : []) : await spacesOf(f.user_id)
  for (const s of spaces) {
    const url = config.url ? `${config.url}/#s-${s.id}` : undefined
    for (const c of await rows(s.id, 'cards')) if (c.due && !c.archivedAt && (f.space_id || c.assignee === f.user_id) && Date.parse(c.due) > from) list.push({ id: c.id, title: (c.doneAt ? '✓ ' : '') + c.title, notes: [s.name, c.notes].filter(Boolean).join('\n\n'), day: c.due, time: c.time, from: c.start, url })
    for (const m of await rows(s.id, 'things')) if (m.type === 'meet' && m.data?.at && m.data.at > from && (f.space_id || m.by === f.user_id || Object.values(m.data.qs ?? {}).some((q: any) => q?.who?.includes(f.user_id)))) list.push({ id: m.id, title: m.name, at: m.data.at, minutes: m.data.minutes, off: !!m.data.off, url })
  }
  const name = f.space_id ? (await app.db.get('SELECT name FROM spaces WHERE id = ?', f.space_id))?.name ?? 'Desk' : 'Desk'
  a.res.writeHead(200, { 'content-type': 'text/calendar; charset=utf-8', 'cache-control': 'private, max-age=300', 'content-disposition': 'inline; filename="desk.ics"' }); a.res.end(ics(name, list))
})

export interface Happening { id: string; title: string; start: number; end: number; /** YYYY-MM-DD, for all-day ones */ day?: string; last?: string; where?: string }
const dayOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
/** Pure: what's on, from a calendar file, with repeats written out. */
export function happenings(file: string, from: number, to: number): Happening[] {
  const out: Happening[] = []
  const stop = Date.now() + 3000
  for (const e of Object.values(ical.sync.parseICS(file))) {
    if (Date.now() > stop) break // a calendar made to be slow gets this much and no more
    if (!e || (e as { type?: string }).type !== 'VEVENT' || out.length > 3000) continue
    const v = e as VEvent, word = (x: unknown) => String((x && typeof x === 'object' && 'val' in x ? (x as { val: unknown }).val : x) ?? '').slice(0, 300); if (v.status === 'CANCELLED' || !v.start) continue
    if (v.rrule && /FREQ=(SECONDLY|MINUTELY|HOURLY)/i.test(String(v.rrule))) continue // nobody meets every minute; somebody might try to make us count them
    try {
      const all = v.rrule ? expandRecurringEvent(v, { from: new Date(from), to: new Date(to) }) : [{ start: v.start, end: v.end ?? v.start, summary: v.summary, isFullDay: v.datetype === 'date' }]
      for (const i of all.slice(0, 1000)) { const s = +i.start, n = +(i.end ?? i.start); if (n < from || s > to || !Number.isFinite(s)) continue; out.push({ id: `${v.uid}:${s}`.slice(0, 300), title: word(i.summary) || 'Busy', start: s, end: n, ...(i.isFullDay ? { day: dayOf(i.start), last: dayOf(new Date(Math.max(s, n - 1))) } : {}), ...(v.location ? { where: word(v.location) } : {}) }) }
    } catch { /* one odd event doesn't spoil the rest */ }
  }
  return out.sort((a, b) => a.start - b.start)
}
async function read(c: { id: string; url: string }) {
  const at = Date.now()
  try {
    const r = await outside(c.url, { max: 5_000_000, ms: 15_000, headers: { accept: 'text/calendar' } }); if (r.status !== 200) throw new Error(`it answered ${r.status}`); if (!/BEGIN:VCALENDAR/.test(r.text.slice(0, 2000))) throw new Error('that isn’t a calendar')
    await app.db.run('UPDATE cals SET at = ?, why = NULL, body = ? WHERE id = ?', at, JSON.stringify(happenings(r.text, at - 45 * 86400_000, at + 200 * 86400_000)), c.id)
  } catch (e) { const why = (e as Error).message.slice(0, 200); log('calendar', why); await app.db.run('UPDATE cals SET at = ?, why = ? WHERE id = ?', at, why, c.id) }
}
const reading = new Map<string, Promise<void>>(), once = (c: { id: string; url: string }) => { let p = reading.get(c.id); if (!p) { p = read(c).finally(() => reading.delete(c.id)); reading.set(c.id, p) } return p }
get('me/calendars', async a => {
  const list = await app.db.all('SELECT * FROM cals WHERE user_id = ?', a.me.id); for (const c of list) if (!c.at || Date.now() - c.at > 15 * 60_000) void once(c as any)
  return list.map(c => ({ id: c.id, name: c.name, host: new URL(c.url).hostname, at: c.at, why: c.why, events: c.body ? JSON.parse(c.body) : [] }))
})
post('me/calendars', async a => {
  slow(`cals:${a.me.id}`, 10, 600_000); const b = await a.body(), url = String(b.url ?? '').trim().replace(/^webcals?:/i, 'https:'); if (!URL.canParse(url) || !/^https?:/.test(url) || url.length > 2000) no(400, 'bad-address'); if ((await app.db.all('SELECT id FROM cals WHERE user_id = ?', a.me.id)).length >= 10) no(409, 'too-many')
  const c = { id: crypto.randomUUID(), url }; await app.db.run('INSERT INTO cals (id, user_id, name, url) VALUES (?, ?, ?, ?)', c.id, a.me.id, String(b.name ?? '').trim().slice(0, 60) || 'Calendar', url); await once(c)
  const got = await app.db.get('SELECT why FROM cals WHERE id = ?', c.id); if (got?.why) { await app.db.run('DELETE FROM cals WHERE id = ?', c.id); return new Reply(422, { error: 'cannot-read', why: got.why }) } return new Reply(201, { id: c.id })
})
del('me/calendars/:id', async a => { if (!await app.db.run('DELETE FROM cals WHERE id = ? AND user_id = ?', a.params[0], a.me.id)) no(404, 'not-found') })
