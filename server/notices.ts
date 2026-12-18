/*
 * The calm inbox. You hear about three things: someone handed or assigned you work, someone mentioned
 * you, someone answered you. Everything else waits quietly in its own place. If you're in a focus
 * block, nothing arrives until it ends (or a limit you can see), unless the sender knocks because it
 * can't wait. The sender is told only "at their next break": never when, never how you're working.
 */
import crypto from 'node:crypto'
import { app, del, get, no, patch, post, type User } from './api'
import { slow } from './auth'
import { after, nudge } from './hub'
import { peopleIn, roleIn } from './access'
import { need } from './spaces'
import { canMail, mail } from './mail'
import { everyone, meetOf, questions, standing } from '../src/lib/meet'
import type { Thing } from '../src/lib/types'
import { config } from './config'
import { push } from './push'

export type NoticeKind = 'assigned' | 'handed' | 'said' | 'agreed' | 'mention' | 'reply' | 'slip' | 'knock' | 'invite' | 'asked' | 'freed' | 'form' | 'meet' | 'ready' | 'off'
const LONGEST = 2 * 3600_000 // nobody waits longer than this, however long a block runs
const until = async (user: string) => { const f = await app.db.get<{ ends: number }>('SELECT ends FROM focusing WHERE user_id = ?', user); return f && f.ends > Date.now() ? Math.min(f.ends, Date.now() + LONGEST) : 0 }

/** Put something in someone's inbox. Waits for their break unless it knocks. Says whether it's waiting. */
export async function notice(to: string, kind: NoticeKind, n: { by?: User | null; space?: string | null; card?: string | null; text?: string; ref?: string }): Promise<'now' | 'break'> {
  if (n.by && n.by.id === to) return 'now'
  if (n.space && !await roleIn(n.space, to)) return 'now' // only people who can open it hear about it, whoever was named
  // Quiet hours hold everything. Focus holds all but knocks, and room invites from anyone if you've chosen "calls always ring".
  const k = await knocksOf(to), quiet = quietUntil(k), focus = kind === 'knock' || (kind === 'invite' && k.ring) ? 0 : await until(to)
  const at = Date.now(), wait = Math.max(quiet, focus), id = at.toString(36).padStart(9, '0') + crypto.randomBytes(5).toString('hex')
  // One line per card and kind until it's been seen, so a burst of changes isn't a burst of noise.
  if (n.card && kind !== 'slip' && kind !== 'knock') await app.db.run('DELETE FROM notices WHERE user_id = ? AND card_id = ? AND kind = ? AND seen IS NULL AND by_id = ?', to, n.card, kind, n.by?.id ?? '')
  await app.db.run('INSERT INTO notices (id, user_id, at, show_at, kind, by_id, by_name, by_color, space_id, card_id, text, ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', id, to, at, wait || at, kind, n.by?.id ?? '', n.by?.name ?? null, n.by?.color ?? null, n.space ?? null, n.card ?? null, (n.text ?? '').slice(0, 600), n.ref ?? null)
  const hush = mutedNow(k, n.space) // a muted space still files its notices, quietly: no ring, no tap, no push
  if (!wait) {
    nudge(to, { t: 'notice', id, hush, kind, by: n.by?.name ?? null, byId: n.by?.id ?? null, color: n.by?.color ?? null, photo: n.by?.photo ?? null, text: (n.text ?? '').slice(0, 160), space: undefined, where: n.space ?? null, card: n.card ?? null, ref: n.ref ?? null, loud: !hush && (kind === 'knock' || kind === 'invite'), ring: !hush && kind === 'invite' })
    // When Desk is closed: a push to every device they asked to be reached on, for what's addressed to them.
    if (PUSHED.has(kind) && !hush) void push(to, { title: kind === 'invite' ? `${n.by?.name ?? 'Someone'} is calling you` : SAYS[kind](n.by?.name ?? 'Someone'), body: kind === 'invite' ? `Into ${n.text || 'a room'}` : (n.text ?? '').slice(0, 140), tag: kind === 'invite' ? `invite-${n.ref ?? id}` : id,
      url: kind === 'invite' && n.ref ? `#room-${n.ref}` : n.card ? `#s-${n.space}` : '#inbox', ring: kind === 'invite', urgent: kind === 'invite' || kind === 'knock' }).catch(() => {})
  }
  return wait ? 'break' : 'now'
}

get('notices', async a => {
  const rows = await app.db.all('SELECT * FROM notices WHERE user_id = ? AND show_at <= ? ORDER BY show_at DESC, id DESC LIMIT 100', a.me.id, Date.now())
  return { waiting: (await app.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM notices WHERE user_id = ? AND show_at > ?', a.me.id, Date.now()))!.n, list: rows.map(r => ({ id: r.id, at: r.show_at, kind: r.kind, by: r.by_id ? { id: r.by_id, name: r.by_name, color: r.by_color } : null, space: r.space_id, card: r.card_id, text: r.text, seen: !!r.seen })) }
})
post('notices/seen', async a => { const b = await a.body(); if (Array.isArray(b.ids)) for (const id of b.ids.slice(0, 200)) await app.db.run('UPDATE notices SET seen = ? WHERE id = ? AND user_id = ? AND seen IS NULL', Date.now(), String(id), a.me.id); else await app.db.run('UPDATE notices SET seen = ? WHERE user_id = ? AND seen IS NULL AND show_at <= ?', Date.now(), a.me.id, Date.now()) })
del('notices/:id', async a => { await app.db.run('DELETE FROM notices WHERE id = ? AND user_id = ?', a.params[0], a.me.id) })

// ---------- focus, and slipping something under the door ----------

/** You've started or stopped a focus block. Only ever used to hold your own messages back. */
post('me/focus', async a => {
  const ends = Number((await a.body()).ends) || 0, now = Date.now()
  if (ends > now) await app.db.run('INSERT INTO focusing (user_id, ends) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET ends = excluded.ends', a.me.id, Math.min(ends, now + 4 * 3600_000))
  else { await app.db.run('DELETE FROM focusing WHERE user_id = ?', a.me.id); const n = await app.db.run('UPDATE notices SET show_at = ? WHERE user_id = ? AND show_at > ?', now, a.me.id, now); if (n) nudge(a.me.id, { t: 'notice', kind: 'freed', count: n }) }
})
/** Everyone you share a space with: the people you can leave a note for. */
async function knows(me: string, other: string) { return !!await app.db.get('SELECT 1 AS x FROM members a JOIN members b ON a.space_id = b.space_id WHERE a.user_id = ? AND b.user_id = ? UNION SELECT 1 FROM org_members a JOIN org_members b ON a.org_id = b.org_id WHERE a.user_id = ? AND b.user_id = ?', me, other, me, other) }
post('slips', async a => {
  slow(`slip:${a.me.id}`, 30)
  const b = await a.body(), to = String(b.to ?? ''), text = String(b.text ?? '').trim(); if (!text) no(400, 'empty'); if (to === a.me.id || !await knows(a.me.id, to)) return no(404, 'not-found')
  if (b.card && b.space) { await need(String(b.space), a.me.id, 'viewer'); if (!await roleIn(String(b.space), to)) no(403, 'cannot-see-it') }
  if (b.urgent) slow(`knock:${a.me.id}`, 5, 3600_000) // knocking is for things that can't wait, so it runs out
  // "At a break" is all that's ever said, even when they're free this minute and it arrives at once.
  await notice(to, b.urgent ? 'knock' : 'slip', { by: a.me, space: b.space ?? null, card: b.card ?? null, text }); return { arrives: b.urgent ? 'now' : 'break' }
})

// ---------- how full your desk is: trade, don't pile ----------

/** Open work in someone's hands, from everything they and the asker both can see, and who asked for it. */
async function load(user: string) { const r = await app.db.all("SELECT r.space_id, r.id, r.data FROM space_rows r WHERE r.kind = 'cards' AND r.gone = 0 AND r.data LIKE ?", `%"assignee":"${user}"%`); return r.map(x => ({ space: x.space_id as string, card: JSON.parse(x.data) })).filter(x => x.card.assignee === user && !x.card.doneAt && !x.card.archivedAt) }
get('me/room', async a => ({ limit: (await app.db.get('SELECT room FROM users WHERE id = ?', a.me.id))?.room ?? null, now: (await load(a.me.id)).length }))
patch('me/room', async a => { const n = (await a.body()).limit; await app.db.run('UPDATE users SET room = ? WHERE id = ?', Number.isInteger(n) && n > 0 && n < 100 ? n : null, a.me.id) })
/** Before giving someone more: is there room? If not, only the things *you* asked them for are shown, so you can choose which waits. */
get('spaces/:id/room/:user', async a => {
  await need(a.params[0], a.me.id, 'editor'); const u = await app.db.get('SELECT room FROM users WHERE id = ?', a.params[1]); if (!await roleIn(a.params[0], a.params[1])) return no(404, 'not-found')
  if (!u?.room) return { full: false }
  const all = await load(a.params[1]); if (all.length < u.room) return { full: false }
  const mine = []; for (const x of all) if (x.card.askedBy === a.me.id && await roleIn(x.space, a.me.id)) mine.push({ space: x.space, id: x.card.id, title: x.card.title, due: x.card.due ?? null })
  return { full: true, yours: mine.slice(0, 30) }
})

// ---------- what's worth telling someone about ----------

/** Names after an @, matched to people who can open the space. Longest name first, so "Ann Lee" isn't just "Ann". */
export function mentioned(text: string, people: { id: string; name: string }[]): string[] {
  const t = text.toLowerCase(), out = new Set<string>()
  for (let i = t.indexOf('@'); i >= 0; i = t.indexOf('@', i + 1)) { const rest = t.slice(i + 1), hit = [...people].sort((a, b) => b.name.length - a.name.length).find(p => { const n = p.name.toLowerCase(); return (rest.startsWith(n) && !/[\p{L}\p{N}]/u.test(rest[n.length] ?? ' ')) || (rest.startsWith(n.split(' ')[0]) && !/[\p{L}\p{N}]/u.test(rest[n.split(' ')[0].length] ?? ' ')) }); if (hit) out.add(hit.id) }
  return [...out]
}
after.push((space, by, changes) => void (async () => {
  if (!by) return
  for (const c of changes) {
    if (c.k === 'things' && c.now?.type === 'meet') {
      const t = c.now as unknown as Thing, was = c.was as unknown as Thing | null, d = meetOf(t), had = new Set(was ? everyone(was) : []), name = t.name || 'a meeting'; if (d.at && d.at < Date.now() - 86400_000) continue
      if (d.off && !(was && meetOf(was).off)) { for (const u of everyone(t)) await notice(u, 'off', { by, space, text: name }); continue }
      for (const q of questions(d)) for (const u of q.who) if (q.text && !had.has(u) && await roleIn(space, u)) { had.add(u); await notice(u, 'meet', { by, space, text: `${q.text} (${name})` }) }
      const all = (x: Thing | null) => { const q = x ? questions(meetOf(x)) : []; return q.length > 0 && q.every(y => y.settled || y.agreed) }; if (all(t) && !all(was) && t.by && standing(d).left) await notice(t.by, 'ready', { by, space, text: name })
      continue
    }
    if (c.k === 'cards' && c.now) {
      const title = String(c.now.title ?? ''), to = c.now.assignee as string | null, h = c.now.handoff as any, was = c.was?.handoff as any
      if (c.set && 'handoff' in c.set) {
        if (h && !h.said && !h.back && !was) await notice(h.to, 'handed', { by, space, card: c.id, text: title })
        else if (h?.said && !was?.said) await notice(h.from, 'said', { by, space, card: c.id, text: h.said })
        else if (h?.back && h.back !== was?.back) await notice(h.to, 'handed', { by, space, card: c.id, text: title })
      }
      const ap = c.now.approval as any, old = c.was?.approval as any
      if (c.set && 'approval' in c.set && ap) { for (const u of ap.ask) if (!old?.ask.includes(u)) await notice(u, 'asked', { by, space, card: c.id, text: title }); if (ap.by && ((ap.ok.length > (old?.ok.length ?? 0)) || (ap.no && ap.no.why !== old?.no?.why))) await notice(ap.by, ap.no ? 'said' : 'agreed', { by, space, card: c.id, text: ap.no?.why ?? title }) }
      if (c.set && 'assignee' in c.set && to && to !== c.was?.assignee) await notice(to, was ? 'agreed' : 'assigned', { by, space, card: c.id, text: title })
      if (c.set?.doneAt && !c.was?.doneAt && c.now.askedBy && c.now.askedBy !== by.id) await notice(String(c.now.askedBy), 'freed', { by, space, card: c.id, text: title })
    } else if (c.k === 'comments' && c.now && !c.was) {
      const text = String(c.now.text), people = await peopleIn(space), named = mentioned(text, people), told = new Set<string>([by.id])
      for (const id of named) { if (told.has(id)) continue; told.add(id); await notice(id, 'mention', { by, space, card: String(c.now.card), text }) }
      // People already in this conversation, and whoever has the card, hear the answer.
      const talk = await app.db.all("SELECT data FROM space_rows WHERE space_id = ? AND kind = 'comments' AND gone = 0 AND data LIKE ?", space, `%"card":"${String(c.now.card).replace(/[%_"\\]/g, '')}"%`), card = await app.db.get("SELECT data FROM space_rows WHERE space_id = ? AND kind = 'cards' AND id = ? AND gone = 0", space, String(c.now.card))
      for (const id of [...talk.map(t => JSON.parse(t.data).by), card && JSON.parse(card.data).assignee]) if (id && !told.has(id) && people.some(p => p.id === id)) { told.add(id); await notice(id, 'reply', { by, space, card: String(c.now.card), text }) }
    }
  }
})().catch(e => console.error('notices', e)))

/** Once a morning, for people who haven't looked in two days and have something waiting. One email, never more. */
export function digest() {
  const go = async () => {
    if (!canMail()) return
    const day = new Date().toISOString().slice(0, 10); await app.db.run("INSERT INTO desk_meta (key, value) VALUES ('digest', '') ON CONFLICT (key) DO NOTHING"); if (!await app.db.run("UPDATE desk_meta SET value = ? WHERE key = 'digest' AND value <> ?", day, day)) return // another server has it
    const old = Date.now() - 2 * 86400_000
    for (const u of await app.db.all('SELECT u.id, u.email, u.name, COUNT(n.id) AS n FROM users u JOIN notices n ON n.user_id = u.id AND n.seen IS NULL AND n.mailed IS NULL AND n.show_at < ? WHERE u.off_at IS NULL AND u.verified IS NOT NULL AND COALESCE((SELECT MAX(seen) FROM sessions s WHERE s.user_id = u.id), 0) < ? GROUP BY u.id, u.email, u.name LIMIT 500', Date.now() - 3600_000, old)) {
      const list = await app.db.all('SELECT kind, by_name, text FROM notices WHERE user_id = ? AND seen IS NULL AND mailed IS NULL ORDER BY show_at DESC LIMIT 8', u.id)
      if (await mail(u.email, `${u.n} ${Number(u.n) === 1 ? 'thing' : 'things'} waiting on your desk`, [`Hello ${u.name},`, ...list.map(n => `• ${SAYS[n.kind as NoticeKind](n.by_name ?? 'Someone')}: ${n.text}`)], { label: 'Open Desk', href: `${config.url || 'http://localhost'}/#inbox` })) await app.db.run('UPDATE notices SET mailed = ? WHERE user_id = ? AND mailed IS NULL', Date.now(), u.id)
    }
    await app.db.run('DELETE FROM notices WHERE show_at < ?', Date.now() - 120 * 86400_000)
  }
  setInterval(() => { const h = new Date(); if (h.getHours() === 8 && h.getMinutes() < 10) void go().catch(() => {}) }, 600_000).unref()
}
export const SAYS: Record<NoticeKind, (who: string) => string> = { invite: w => `${w} invited you into`, assigned: w => `${w} gave you`, handed: w => `${w} is handing you`, said: w => `${w} said it back`, agreed: w => `${w} said yes`, mention: w => `${w} mentioned you`, reply: w => `${w} answered`, slip: w => `${w} left you a note`, knock: w => `${w} knocked`, asked: w => `${w} needs your yes`, freed: w => `${w} finished what you asked for`, form: w => `${w} sent a request`, meet: w => `${w} asks you, before a meeting`, ready: () => 'Everyone has answered, and nobody needs to talk', off: w => `${w} called it off. Everything’s settled` }

// ---------- knocks: invites into a room, and when not to be reached ----------

/** What reaches someone through a push when Desk is closed: only what's addressed to them. */
const PUSHED = new Set<NoticeKind>(['invite', 'knock', 'mention', 'asked', 'handed', 'assigned', 'slip'])
export interface Knocks { quiet?: { from: string; to: string } | null; tz?: number; ring?: boolean; /** Spaces that stay quiet: id → until (ms; 0 for good). */ muted?: Record<string, number> }
const mutedNow = (k: Knocks, space?: string | null) => !!space && k.muted?.[space] !== undefined && (k.muted[space] === 0 || k.muted[space] > Date.now())
export async function knocksOf(user: string): Promise<Knocks> { try { return JSON.parse((await app.db.get<{ knocks: string | null }>('SELECT knocks FROM users WHERE id = ?', user))?.knocks || '{}') } catch { return {} } }
const mins = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m }
/** Pure: if it's quiet hours for them right now (in their own time zone), when they end; else 0. */
export function quietUntil(k: Knocks, now = Date.now()): number {
  if (!k.quiet) return 0
  const local = new Date(now - (k.tz ?? 0) * 60_000), m = local.getUTCHours() * 60 + local.getUTCMinutes(), from = mins(k.quiet.from), to = mins(k.quiet.to)
  const inside = from <= to ? m >= from && m < to : m >= from || m < to
  if (!inside) return 0
  const left = (to - m + 1440) % 1440 || 1440
  return now + left * 60_000 - local.getUTCSeconds() * 1000
}
get('me/knocks', async a => knocksOf(a.me.id))
patch('me/knocks', async a => {
  // Only what's sent changes: setting quiet hours doesn't forget your mutes, and the other way round.
  const b = await a.body(), was = await knocksOf(a.me.id), hhmm = /^([01]\d|2[0-3]):[0-5]\d$/, k: Knocks = { ...was }
  if ('quiet' in b) k.quiet = b.quiet && hhmm.test(b.quiet.from) && hhmm.test(b.quiet.to) && b.quiet.from !== b.quiet.to ? { from: b.quiet.from, to: b.quiet.to } : null
  if ('tz' in b) k.tz = Number.isInteger(b.tz) && Math.abs(b.tz) <= 840 ? b.tz : 0
  if ('ring' in b) k.ring = !!b.ring
  if (b.mute && typeof b.mute.space === 'string' && b.mute.space.length < 80) {
    const m = { ...(k.muted ?? {}) }, until = Number(b.mute.until)
    if (b.mute.until === null) delete m[b.mute.space]; else m[b.mute.space] = Number.isFinite(until) && until >= 0 ? until : 0
    for (const [id, t] of Object.entries(m)) if (t && t < Date.now()) delete m[id] // tidy away mutes that have run out
    k.muted = Object.fromEntries(Object.entries(m).slice(-200))
  }
  await app.db.run('UPDATE users SET knocks = ? WHERE id = ?', JSON.stringify(k), a.me.id); return k
})
/** Call someone into a room: it rings for them, on every screen they've let Desk reach. Only people you share something with. */
post('invites', async a => {
  slow(`invite:${a.me.id}`, 30)
  const b = await a.body(), to = String(b.to ?? ''), room = String(b.room ?? '').slice(0, 80), name = String(b.name ?? '').trim().slice(0, 80)
  if (!/^[\w.-]{4,80}$/.test(room) || room.startsWith('priv-')) no(400, 'bad-room') // a private room's key never passes through here
  if (to === a.me.id || !await knows(a.me.id, to)) return no(404, 'not-found')
  return { rings: await notice(to, 'invite', { by: a.me, text: name || 'a room', ref: room }) === 'now' }
})
/** "Not now", with a word: the caller hears it straight away. */
post('invites/:id/answer', async a => {
  const n = await app.db.get<{ by_id: string; ref: string | null; text: string | null }>("SELECT by_id, ref, text FROM notices WHERE id = ? AND user_id = ? AND kind = 'invite'", a.params[0], a.me.id); if (!n) return no(404, 'not-found')
  const said = String((await a.body()).text ?? '').trim().slice(0, 80) || 'Not now'
  await app.db.run('UPDATE notices SET seen = ? WHERE id = ?', Date.now(), a.params[0])
  if (n.by_id) await notice(n.by_id, 'slip', { by: a.me, text: `${said} (about ${n.text || 'the room'})` })
  return { ok: true }
})
/** Everyone you could call or leave a note for: the people you share a space or an organisation with. */
get('me/people', async a => (await app.db.all(`SELECT DISTINCT u.id, u.name, u.color, u.photo FROM users u WHERE u.off_at IS NULL AND u.id <> ? AND u.id IN (
    SELECT b.user_id FROM members a JOIN members b ON a.space_id = b.space_id WHERE a.user_id = ?
    UNION SELECT b.user_id FROM org_members a JOIN org_members b ON a.org_id = b.org_id WHERE a.user_id = ?) ORDER BY u.name LIMIT 300`, a.me.id, a.me.id, a.me.id))
  .map(r => ({ id: r.id, name: r.name, color: r.color, photo: r.photo ?? null })))
