/*
 * Whoever runs this server (docs/design-plan.md §9.4), and everyone's photo.
 *
 * A server admin is someone listed by email in DESK_ADMINS whose account has proved it owns that address
 * (a confirmed email, or a company / Google sign-in that vouched for it), or someone another admin made one.
 * A server with no email set up can't confirm anyone, so while no admin is confirmed the server prints a
 * one-time setup code in its log: entering it proves you're at the machine, and confirms you.
 *
 * To everyone else, every admin address answers 404: there's nothing here to find.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { app, del, get, no, patch, post, Reply, type Ask, type User } from './api'
import type { Val } from './db'
import { config } from './config'
import { delBlob, getBlob, putBlob } from './blobs'
import { audit } from './audit'
import { backup, listBackups } from './backup'
import { canMail, mail } from './mail'
import { joining, ownUrl, signOutFully, slow, ticket } from './auth'
import { liveStats } from './live'
import { log } from './http'

const listed = () => (process.env.DESK_ADMINS ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean)

export async function isServerAdmin(u: User | null | undefined): Promise<boolean> {
  if (!u) return false
  if (await app.db.get('SELECT 1 AS x FROM server_admins WHERE user_id = ?', u.id)) return true
  if (!listed().includes(u.email.toLowerCase())) return false
  return !!(await app.db.get<{ verified: number | null }>('SELECT verified FROM users WHERE id = ?', u.id))?.verified
}

// ---------- the setup code ----------
let code: string | null = null
const fmt = (c: string) => c.match(/.{1,4}/g)!.join('-')
/** While nobody is a confirmed admin, a code in the log lets the person at the machine claim the server. */
export async function offerSetupCode() {
  const any = await app.db.get('SELECT 1 AS x FROM server_admins') ?? (listed().length ? await app.db.get(`SELECT 1 AS x FROM users WHERE verified IS NOT NULL AND lower(email) IN (${listed().map(() => '?').join(',')})`, ...listed()) : null)
  if (any) { code = null; return }
  code = crypto.randomBytes(6).toString('hex').toUpperCase()
  log(`No server admin yet. To claim this server, sign in${listed().length ? ` as ${listed().join(' or ')}` : ''}, open Admin from your profile, and enter the setup code ${fmt(code)}`)
}
post('admin/claim', async a => {
  slow(`claim:${a.ip}`, 10, 15 * 60_000) // a 48-bit code: ten tries a quarter-hour is nowhere near guessing it
  const b = await a.body(), given = String(b.code ?? '').replace(/[^0-9a-f]/gi, '').toUpperCase()
  if (!code || listed().length && !listed().includes(a.me.email.toLowerCase())) no(404, 'not-found')
  if (given.length !== code!.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(code!))) no(400, 'wrong-code')
  await app.db.run('UPDATE users SET verified = COALESCE(verified, ?) WHERE id = ?', Date.now(), a.me.id)
  await app.db.run('INSERT INTO server_admins (user_id, by_id, at) VALUES (?, ?, ?) ON CONFLICT (user_id) DO NOTHING', a.me.id, a.me.id, Date.now())
  code = null; await audit(a, null, 'admin.claimed', a.me.id)
  return { admin: true }
})
/** Can this person claim the server with a code right now? (So the page knows whether to offer it.) */
get('admin/claimable', async a => ({ claimable: !!code && (!listed().length || listed().includes(a.me.email.toLowerCase())) }))

// ---------- the admin pages ----------
const need = async (a: Ask) => { if (!await isServerAdmin(a.me)) no(404, 'not-found') }
const did = (a: Ask, action: string, target: string | null = null, detail: Record<string, unknown> = {}) => audit(a, null, `admin.${action}`, target, detail)
const sizeOf = (p: string): number => { try { const s = fs.statSync(p); return s.isDirectory() ? fs.readdirSync(p).reduce((n, f) => n + sizeOf(path.join(p, f)), 0) : s.size } catch { return 0 } }
const n = async (sql: string, ...args: Val[]) => Number((await app.db.get<{ n: number }>(sql, ...args))?.n ?? 0)

get('admin/overview', async a => {
  await need(a)
  const last = listBackups().at(-1), live = liveStats()
  return {
    people: await n('SELECT COUNT(*) AS n FROM users'), off: await n('SELECT COUNT(*) AS n FROM users WHERE off_at IS NOT NULL'),
    orgs: await n('SELECT COUNT(*) AS n FROM orgs'), spaces: await n('SELECT COUNT(*) AS n FROM spaces'),
    online: live.people, rooms: live.rooms, signedInToday: await n('SELECT COUNT(DISTINCT user_id) AS n FROM sessions WHERE seen > ?', Date.now() - 86400_000),
    storage: app.db.kind === 'sqlite' ? sizeOf(config.home) : sizeOf(path.join(config.home, 'files')), database: app.db.kind,
    backups: app.db.kind === 'sqlite' ? { last: last ?? null, count: listBackups().length } : null,
  }
})

get('admin/people', async a => {
  await need(a)
  const q = `%${a.q('q').trim().toLowerCase().slice(0, 80)}%`, admins = new Set(listed())
  const rows = await app.db.all(`SELECT u.id, u.name, u.email, u.color, u.photo, u.created, u.verified, u.off_at, (SELECT MAX(seen) FROM sessions s WHERE s.user_id = u.id) AS seen, (SELECT 1 FROM server_admins x WHERE x.user_id = u.id) AS made
    FROM users u WHERE lower(u.name) LIKE ? OR lower(u.email) LIKE ? ORDER BY u.created DESC LIMIT 200`, q, q)
  return rows.map(r => ({ id: r.id, name: r.name, email: r.email, color: r.color, photo: r.photo ?? null, created: Number(r.created), verified: !!r.verified, off: !!r.off_at, seen: r.seen ? Number(r.seen) : null,
    admin: !!r.made || (admins.has(String(r.email).toLowerCase()) && !!r.verified), listed: admins.has(String(r.email).toLowerCase()) }))
})
const person = async (a: Ask) => { await need(a); const u = await app.db.get<{ id: string; email: string; name: string }>('SELECT id, email, name FROM users WHERE id = ?', a.params[0]); if (!u) no(404, 'not-found'); return u! }
post('admin/people/:id/off', async a => {
  const u = await person(a), off = !!(await a.body()).off
  if (u.id === a.me.id) no(400, 'not-yourself')
  await app.db.run('UPDATE users SET off_at = ? WHERE id = ?', off ? Date.now() : null, u.id)
  if (off) await signOutFully(u.id)
  await did(a, off ? 'switched-off' : 'switched-on', u.id); return { off }
})
post('admin/people/:id/sign-out', async a => { const u = await person(a); await signOutFully(u.id); await did(a, 'signed-out', u.id); return { ok: true } })
post('admin/people/:id/admin', async a => {
  const u = await person(a), on = !!(await a.body()).admin
  if (u.id === a.me.id && !on) no(400, 'not-yourself')
  if (on) await app.db.run('INSERT INTO server_admins (user_id, by_id, at) VALUES (?, ?, ?) ON CONFLICT (user_id) DO NOTHING', u.id, a.me.id, Date.now())
  else await app.db.run('DELETE FROM server_admins WHERE user_id = ?', u.id)
  await did(a, on ? 'made-admin' : 'removed-admin', u.id); return { admin: on }
})
/** A way back in for someone locked out: emailed when email works, else handed to the admin to pass on. */
post('admin/people/:id/reset', async a => {
  const u = await person(a); slow(`admin-reset:${a.me.id}`, 20)
  const link = `${ownUrl()}/#reset-${await ticket('reset', 60, u.id)}`
  const sent = canMail() && await mail(u.email, 'A way back into Desk', [`Hello ${u.name},`, 'Someone who runs this Desk server sent you a way to set a new password. It works once, for an hour.'], { label: 'Set a new password', href: link })
  await did(a, 'reset-link', u.id, { sent }); return sent ? { sent: true } : { sent: false, link }
})

get('admin/joining', async a => { await need(a); return joining() })
patch('admin/joining', async a => {
  await need(a)
  const b = await a.body(), mode = ['open', 'invite', 'domains'].includes(b.mode) ? b.mode : no(400, 'bad-mode')
  const domains = (Array.isArray(b.domains) ? b.domains : []).map((d: unknown) => String(d).trim().toLowerCase().replace(/^@/, '')).filter((d: string) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)).slice(0, 50)
  await app.db.run("INSERT INTO server_settings (key, value) VALUES ('joining', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", JSON.stringify({ mode, domains }))
  await did(a, 'joining', null, { mode, domains }); return { mode, domains }
})

get('admin/orgs', async a => {
  await need(a)
  return (await app.db.all(`SELECT o.id, o.name, o.created, (SELECT COUNT(*) FROM org_members m WHERE m.org_id = o.id) AS people,
    (SELECT COUNT(*) FROM spaces s WHERE s.org_id = o.id) AS spaces FROM orgs o ORDER BY o.created DESC LIMIT 500`).catch(() => app.db.all('SELECT o.id, o.name, o.created, (SELECT COUNT(*) FROM org_members m WHERE m.org_id = o.id) AS people FROM orgs o ORDER BY o.created DESC LIMIT 500')))
    .map(r => ({ id: r.id, name: r.name, created: Number(r.created), people: Number(r.people), spaces: r.spaces != null ? Number(r.spaces) : null }))
})

/** Each part that needs setting up, and whether it is: plain words, no jargon. */
get('admin/checks', async a => {
  await need(a)
  const https = config.url.startsWith('https://')
  return [
    { id: 'address', name: 'Web address', state: https ? 'working' : config.url ? 'attention' : 'not-set', says: https ? config.url : config.url ? `${config.url} isn't HTTPS, so passkeys and calls won't work for others` : 'Not set (DESK_URL). Links in emails will point at localhost' },
    { id: 'mail', name: 'Email', state: canMail() ? 'working' : 'not-set', says: canMail() ? 'Set up. Send yourself a test to be sure' : 'Not set up (SMTP_URL). You hand out invitation and reset links yourself', test: canMail() },
    { id: 'ai', name: 'AI helper', state: process.env.DESK_AI_URL || process.env.ANTHROPIC_API_KEY ? 'working' : 'not-set', says: process.env.DESK_AI_URL ? `Your own model at ${process.env.DESK_AI_URL}` : process.env.ANTHROPIC_API_KEY ? 'Claude' : 'Not set up. Desk looks for a local Ollama by itself' },
    { id: 'captions', name: 'Captions', state: process.env.DESK_CAPTIONS_URL ? 'working' : 'not-set', says: process.env.DESK_CAPTIONS_URL ? `Your speech model at ${process.env.DESK_CAPTIONS_URL}` : 'Not set up (DESK_CAPTIONS_URL)' },
    { id: 'calls', name: 'Big calls', state: config.livekit.url ? 'working' : 'not-set', says: config.livekit.url ? `LiveKit at ${config.livekit.url}` : 'Calls go browser to browser, best for small groups. LiveKit carries bigger ones' },
  ]
})
post('admin/checks/mail', async a => { await need(a); slow(`mailtest:${a.me.id}`, 5); const ok = canMail() && await mail(a.me.email, 'Desk can send email', ['This is the test you asked for. Email from this server works.']); await did(a, 'mail-test', null, { ok }); return { ok } })
post('admin/backup', async a => { await need(a); if (app.db.kind !== 'sqlite') no(400, 'postgres-backs-itself-up'); const name = backup(); await did(a, 'backup', name); return { name } })

// ---------- photos ----------
const PHOTOS = path.join(config.home, 'photos'), MAXPHOTO = 1024 * 1024
/** What the bytes really are, whatever the request claims. */
const kindOf = (b: Buffer) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg' : b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : null
post('me/photo', async a => {
  slow(`photo:${a.me.id}`, 20)
  const parts: Buffer[] = []; let size = 0
  for await (const c of a.req) { size += (c as Buffer).length; if (size > MAXPHOTO) no(413, 'too-big'); parts.push(c as Buffer) }
  const body = Buffer.concat(parts), type = kindOf(body); if (!type) no(400, 'not-a-photo')
  const v = crypto.createHash('sha256').update(body).digest('hex').slice(0, 12) + '.' + type!.split('/')[1]
  await putBlob(`photo:${a.me.id}`, path.join(PHOTOS, a.me.id), body)
  await app.db.run('UPDATE users SET photo = ? WHERE id = ?', v, a.me.id)
  return new Reply(201, { photo: v })
})
del('me/photo', async a => { try { await delBlob(`photo:${a.me.id}`, path.join(PHOTOS, a.me.id)) } catch { /* gone */ } await app.db.run('UPDATE users SET photo = NULL WHERE id = ?', a.me.id); return { photo: null } })
/** Anyone signed in can see a face; the address carries the version, so it can be cached for good. */
get('photos/:id', async a => {
  const id = a.params[0]; if (!/^[\w-]{8,60}$/.test(id)) no(404, 'not-found')
  const u = await app.db.get<{ photo: string | null }>('SELECT photo FROM users WHERE id = ?', id); if (!u?.photo) no(404, 'not-found')
  const bytes = await getBlob(`photo:${id}`, path.join(PHOTOS, id)); if (!bytes) no(404, 'not-found')
  const type = `image/${u!.photo!.split('.')[1] === 'jpeg' ? 'jpeg' : u!.photo!.split('.')[1]}`
  a.res.writeHead(200, { 'content-type': type, 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" })
  a.res.end(bytes); return undefined
})

/** For tests only: the code the log would show. */
export const setupCodeNow = () => code
