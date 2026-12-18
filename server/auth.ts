/*
 * Accounts and ways in: password (scrypt), two-step codes, passkeys, and links by email. Signing in
 * with Google, Microsoft or a company's own sign-in is in sso.ts.
 * Passwords, session tokens and links are stored only as hashes. Answers never say whether an account exists.
 */
import crypto from 'node:crypto'
import { promisify } from 'node:util'
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server'
import { isServerAdmin } from './admin'
import { app, del, get, no, open, patch, post, Reply, type Ask, type User } from './api'
import { config } from './config'
import { tooMany } from './http'
import { auditPerson } from './audit'
import { canMail, mail } from './mail'

const SESSION_DAYS = 60
export const sha = (t: string) => crypto.createHash('sha256').update(t).digest('hex')
export const secret = (n = 24) => crypto.randomBytes(n).toString('base64url')
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/
export const slow = (key: string, max = 10, ms = 60_000) => { if (tooMany(key, max, ms)) no(429, 'slow-down') }

// ---------- passwords ----------

// Hashing is slow on purpose; it runs off the main thread so one sign-in never holds everyone else up.
const scrypt = promisify(crypto.scrypt) as (p: string, salt: Buffer, n: number) => Promise<Buffer>
export async function hashPass(p: string) { const salt = crypto.randomBytes(16); return `scrypt$${salt.toString('base64')}$${(await scrypt(p, salt, 64)).toString('base64')}` }
const NOBODY = `scrypt$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(64).toString('base64')}`
async function checkPass(p: string, stored: string) {
  const [how, salt, hash] = stored.split('$'); if (how !== 'scrypt') { await scrypt(p, Buffer.alloc(16), 64); return false } // signs in another way
  const a = await scrypt(p, Buffer.from(salt, 'base64'), 64), b = Buffer.from(hash, 'base64')
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}
const goodPass = (p: unknown) => { const s = String(p ?? ''); if (s.length < 8 || s.length > 200) no(400, 'weak-password'); return s }

// ---------- sessions ----------

export const publicUser = (u: User) => ({ id: u.id, name: u.name, color: u.color, email: u.email, photo: u.photo ?? null })
const deviceOf = (ua = '') => { const b = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'A browser', o = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : ''; return o ? `${b} on ${o}` : b }
export async function newSession(userId: string, a: Pick<Ask, 'ip' | 'req'>, via: string) {
  const t = secret(), now = Date.now()
  await app.db.run('INSERT INTO sessions (hash, user_id, created, seen, device, ip, via) VALUES (?, ?, ?, ?, ?, ?, ?)', sha(t), userId, now, now, deviceOf(a.req.headers['user-agent']), a.ip, via)
  return t
}
/** The signed-in person for a token, or null. Expired sessions are removed; people who've been switched off are out at once. */
export async function userFor(t: string | null | undefined, ip?: string): Promise<User | null> {
  if (!t || t.length > 100) return null
  const row = await app.db.get('SELECT u.id, u.email, u.name, u.color, u.photo, u.off_at, s.seen FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.hash = ?', sha(t))
  if (!row || row.off_at) return null
  if (Date.now() - row.seen > SESSION_DAYS * 86400_000) { await app.db.run('DELETE FROM sessions WHERE hash = ?', sha(t)); return null }
  if (Date.now() - row.seen > 3600_000) await app.db.run('UPDATE sessions SET seen = ?, ip = COALESCE(?, ip) WHERE hash = ?', Date.now(), ip ?? null, sha(t))
  return { id: row.id, email: row.email, name: row.name, color: row.color, photo: row.photo ?? null }
}
/** Set by the live part: drop someone's open connections. */
export const live = { dropUser: (_id: string) => {}, dropSession: (_hash: string) => {} }
/** Set by spaces and organisations: what someone gets when they sign in. */
export const belongs = { spaces: async (_id: string): Promise<unknown[]> => [], orgs: async (_id: string): Promise<unknown[]> => [] }
export const welcome = async (u: User, token: string) => ({ token, user: publicUser(u), spaces: await belongs.spaces(u.id), orgs: await belongs.orgs(u.id) })

// ---------- one-time links and tickets ----------

export async function ticket(kind: string, minutes: number, userId: string | null, data: unknown = {}) {
  const t = secret()
  await app.db.run('DELETE FROM one_time WHERE expires < ?', Date.now())
  await app.db.run('INSERT INTO one_time (hash, kind, user_id, data, expires) VALUES (?, ?, ?, ?, ?)', sha(t), kind, userId, JSON.stringify(data), Date.now() + minutes * 60_000)
  return t
}
/** Use a ticket up. Works once. */
export async function redeem<T = any>(kind: string, t: unknown): Promise<{ user: string | null; data: T } | null> {
  const h = sha(String(t ?? '')), row = await app.db.get('SELECT user_id, data, expires FROM one_time WHERE hash = ? AND kind = ?', h, kind)
  if (!row || !await app.db.run('DELETE FROM one_time WHERE hash = ?', h) || row.expires < Date.now()) return null
  return { user: row.user_id, data: JSON.parse(row.data) }
}
/** Look at a ticket without using it up. */
const peek = async (kind: string, t: unknown) => app.db.get('SELECT user_id, data FROM one_time WHERE hash = ? AND kind = ? AND expires > ?', sha(String(t ?? '')), kind, Date.now())
/** For links that are emailed: never from the request, because whoever is asking writes that. */
export const ownUrl = () => config.url || `http://localhost:${config.port}`
export const appUrl = (a: Pick<Ask, 'req'>) => config.url || `${config.proxies && a.req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${a.req.headers.host ?? 'localhost'}`

// ---------- two-step codes (RFC 6238, what every authenticator app speaks) ----------

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export const base32 = (b: Buffer) => { let bits = '', out = ''; for (const x of b) bits += x.toString(2).padStart(8, '0'); for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return out }
const unbase32 = (s: string) => { let bits = ''; for (const c of s) bits += B32.indexOf(c).toString(2).padStart(5, '0'); return Buffer.from((bits.match(/.{8}/g) ?? []).map(x => parseInt(x, 2))) }
/** Pure: the six digits for a moment. */
export function totp(key: string, at = Date.now()) {
  const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)))
  const h = crypto.createHmac('sha1', unbase32(key)).update(b).digest(), o = h[19] & 15
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}
const rightCode = (key: string, code: string) => [-1, 0, 1].some(n => crypto.timingSafeEqual(Buffer.from(totp(key, Date.now() + n * 30_000)), Buffer.from(code.padEnd(6).slice(0, 6))))
/** A code from the app, or one of the spare ones (which then stops working). */
async function secondStep(userId: string, code: string) {
  slow(`code:${userId}`, 8)
  const u = await app.db.get('SELECT totp, codes FROM users WHERE id = ?', userId), c = code.replace(/[\s-]/g, '').toLowerCase()
  if (!u?.totp) return true
  if (/^\d{6}$/.test(c) && rightCode(u.totp, c)) return true
  const spare: string[] = JSON.parse(u.codes ?? '[]'), i = spare.indexOf(sha(c)); if (i < 0) return false
  spare.splice(i, 1); return !!await app.db.run('UPDATE users SET codes = ? WHERE id = ? AND codes = ?', JSON.stringify(spare), userId, u.codes)
}

// ---------- in and out ----------

open.get('auth/ways', async () => ({ signup: (await joining()).mode === 'open' ? 'open' : 'invite', mail: canMail(), door: config.door, ways: config.oidc.map(p => ({ id: p.id, name: p.name })) }))
open.post('auth/signup', async a => {
  // Per address, generous enough for a class signing up together on campus Wi-Fi (one shared address).
  slow(`signup:${a.ip}`, 30)
  const b = await a.body(), email = String(b.email ?? '').trim().toLowerCase(), name = String(b.name ?? '').trim().slice(0, 40)
  if (!EMAIL.test(email)) no(400, 'bad-email')
  if (!name) no(400, 'bad-name')
  const pass = goodPass(b.password)
  if (!await mayJoin(email) && !await app.db.get('SELECT 1 AS x FROM org_invites WHERE hash = ? AND expires > ?', sha(String(b.invite ?? '')), Date.now()) && !await app.db.get('SELECT 1 AS x FROM invites WHERE hash = ? AND expires > ?', sha(String(b.invite ?? '')), Date.now()) && await app.db.get('SELECT 1 AS x FROM users')) no(403, 'invite-only')
  if (await app.db.get('SELECT 1 AS x FROM users WHERE email = ?', email)) no(409, 'email-taken')
  const u: User = { id: crypto.randomUUID(), email, name, color: Number.isInteger(b.color) && b.color >= 0 && b.color < 8 ? b.color : 5 }
  await app.db.run('INSERT INTO users (id, email, name, color, pass, created) VALUES (?, ?, ?, ?, ?, ?)', u.id, u.email, u.name, u.color, await hashPass(pass), Date.now())
  // The desktop app's private server: whoever makes the first account there looks after it.
  if (config.local && !await app.db.get('SELECT 1 AS x FROM server_admins')) await app.db.run('INSERT INTO server_admins (user_id, by_id, at) VALUES (?, ?, ?) ON CONFLICT (user_id) DO NOTHING', u.id, u.id, Date.now())
  if (canMail()) void ticket('verify', 60 * 24 * 3, u.id).then(t => mail(email, 'Confirm your email for Desk', [`Hello ${name},`, 'Please confirm this is your address, so you can get back in if you forget your password.'], { label: 'Confirm', href: `${ownUrl()}/#verify-${t}` }))
  return new Reply(201, await welcome(u, await newSession(u.id, a, 'password')))
})
open.post('auth/login', async a => {
  const b = await a.body(), email = String(b.email ?? '').trim().toLowerCase()
  // Guessing is limited per account (10/min); the per-address limit only stops floods.
  slow(`login:${a.ip}`, 60); slow(`login:${email}`, 10)
  const row = await app.db.get('SELECT id, email, name, color, pass, totp, off_at FROM users WHERE email = ?', email)
  // Same answer, in the same time, for unknown email and wrong password.
  const right = await checkPass(String(b.password ?? '').slice(0, 200), row?.pass ?? NOBODY)
  if (!row || !right || row.off_at) { if (row) await auditPerson({ ip: a.ip, me: row as User }, 'sign-in.failed'); return no(401, 'wrong-login') }
  if (await ssoOnly(row.id)) no(403, 'use-company-sign-in')
  if (row.totp) return { need: 'code', ticket: await ticket('second', 10, row.id) }
  await auditPerson({ ip: a.ip, me: row as User }, 'sign-in', { via: 'password' })
  return welcome(row as User, await newSession(row.id, a, 'password'))
})
/** An organisation can insist on its own sign-in. Its owners keep their password, so a broken setting can't lock everyone out. */
async function ssoOnly(userId: string) { for (const o of await app.db.all('SELECT o.settings, m.role FROM org_members m JOIN orgs o ON o.id = m.org_id WHERE m.user_id = ?', userId)) if (o.role !== 'owner' && JSON.parse(o.settings).ssoOnly) return true; return false }
open.post('auth/code', async a => {
  slow(`login:${a.ip}`, 60)
  const b = await a.body(), t = await peek('second', b.ticket); if (!t) return no(401, 'start-again')
  if (!await secondStep(t.user_id, String(b.code ?? ''))) no(401, 'wrong-code')
  await redeem('second', b.ticket)
  const u = await app.db.get<User>('SELECT id, email, name, color FROM users WHERE id = ?', t.user_id)
  await auditPerson({ ip: a.ip, me: u! }, 'sign-in', { via: 'password and code' })
  return welcome(u!, await newSession(u!.id, a, 'two-step'))
})
post('auth/logout', async a => { await app.db.run('DELETE FROM sessions WHERE hash = ?', sha(a.token)); live.dropSession(sha(a.token)) })

open.post('auth/forgot', async a => {
  slow(`forgot:${a.ip}`, 6)
  const email = String((await a.body()).email ?? '').trim().toLowerCase(), u = await app.db.get<User>('SELECT id, name, email, color FROM users WHERE email = ?', email)
  if (!canMail()) return no(503, 'no-mail')
  // Said the same way whether or not there's an account.
  if (u) void ticket('reset', 45, u.id).then(t => mail(u.email, 'Choose a new Desk password', [`Hello ${u.name},`, 'Someone, hopefully you, asked to choose a new password. The link works once, for 45 minutes. If it wasn’t you, ignore this and nothing changes.'], { label: 'Choose a password', href: `${ownUrl()}/#reset-${t}` }))
})
open.post('auth/reset', async a => {
  slow(`reset:${a.ip}`, 10)
  const b = await a.body(), pass = goodPass(b.password), t = await redeem('reset', b.token); if (!t?.user) return no(404, 'link-used')
  await app.db.run('UPDATE users SET pass = ?, verified = COALESCE(verified, ?) WHERE id = ?', await hashPass(pass), Date.now(), t.user)
  // A reset is for when something may have gone wrong, so tokens and calendar addresses go too.
  await signOutFully(t.user)
  const u = await app.db.get<User & { totp: string | null }>('SELECT id, email, name, color, totp FROM users WHERE id = ?', t.user)
  await auditPerson({ ip: a.ip, me: u! }, 'password.reset')
  return u!.totp ? { need: 'code', ticket: await ticket('second', 10, u!.id) } : welcome(u!, await newSession(u!.id, a, 'reset'))
})
open.post('auth/verify', async a => { const t = await redeem('verify', (await a.body()).token); if (!t?.user) return no(404, 'link-used'); await app.db.run('UPDATE users SET verified = ? WHERE id = ?', Date.now(), t.user); return { ok: true } })

// ---------- you ----------

get('me', async a => {
  const u = await app.db.get('SELECT verified, totp, pass FROM users WHERE id = ?', a.me.id)
  return { admin: await isServerAdmin(a.me), user: publicUser(a.me), spaces: await belongs.spaces(a.me.id), orgs: await belongs.orgs(a.me.id), verified: !!u?.verified, twoStep: !!u?.totp, hasPassword: String(u?.pass).startsWith('scrypt$') }
})
patch('me', async a => {
  const b = await a.body(), name = b.name != null ? String(b.name).trim().slice(0, 40) : a.me.name, color = Number.isInteger(b.color) && b.color >= 0 && b.color < 8 ? b.color : a.me.color
  if (!name) no(400, 'bad-name')
  await app.db.run('UPDATE users SET name = ?, color = ? WHERE id = ?', name, color, a.me.id)
  return { user: publicUser({ ...a.me, name, color }) }
})
/** Every way in but the password itself: sessions, tokens for other tools, calendar addresses. */
export async function signOutFully(user: string) { for (const t of ['sessions', 'api_keys', 'feeds']) await app.db.run(`DELETE FROM ${t} WHERE user_id = ?`, user); live.dropUser(user) }
/** Before anything that could take an account over: prove it's still you. */
async function prove(a: Ask, b: any) {
  slow(`prove:${a.me.id}`, 8)
  const u = await app.db.get('SELECT pass, totp FROM users WHERE id = ?', a.me.id)
  if (String(u!.pass).startsWith('scrypt$')) { if (!await checkPass(String(b.current ?? '').slice(0, 200), u!.pass)) no(401, 'wrong-password') }
  else { const s = await app.db.get('SELECT created FROM sessions WHERE hash = ?', sha(a.token)); if (!s || Date.now() - s.created > 15 * 60_000) no(401, 'sign-in-again') }
}
post('me/password', async a => {
  const b = await a.body(), pass = goodPass(b.password); await prove(a, b)
  await app.db.run('UPDATE users SET pass = ? WHERE id = ?', await hashPass(pass), a.me.id)
  await app.db.run('DELETE FROM sessions WHERE user_id = ? AND hash <> ?', a.me.id, sha(a.token)); await auditPerson(a, 'password.changed')
})
get('me/sessions', async a => (await app.db.all('SELECT hash, created, seen, device, ip, via FROM sessions WHERE user_id = ? ORDER BY seen DESC', a.me.id)).map(s => ({ id: s.hash.slice(0, 16), device: s.device ?? 'A browser', ip: s.ip, via: s.via, created: s.created, seen: s.seen, here: s.hash === sha(a.token) })))
del('me/sessions/:id', async a => {
  const mine = await app.db.all<{ hash: string }>('SELECT hash FROM sessions WHERE user_id = ?', a.me.id), want = a.params[0] === 'others' ? mine.filter(s => s.hash !== sha(a.token)) : mine.filter(s => s.hash.startsWith(a.params[0]) && a.params[0].length === 16)
  for (const s of want) { await app.db.run('DELETE FROM sessions WHERE hash = ?', s.hash); live.dropSession(s.hash) }
  return { ended: want.length }
})
post('me/two-step/start', async a => { const key = base32(crypto.randomBytes(20)); return { key, ticket: await ticket('totp', 15, a.me.id, { key }), uri: `otpauth://totp/Desk:${encodeURIComponent(a.me.email)}?secret=${key}&issuer=Desk` } })
post('me/two-step', async a => {
  const b = await a.body(), t = await peek('totp', b.ticket); slow(`code:${a.me.id}`, 8)
  if (!t || t.user_id !== a.me.id) return no(401, 'start-again')
  const { key } = JSON.parse(t.data) as { key: string }; if (!rightCode(key, String(b.code ?? '').replace(/\s/g, ''))) no(401, 'wrong-code')
  await prove(a, b); await redeem('totp', b.ticket)
  const spare = Array.from({ length: 8 }, () => base32(crypto.randomBytes(5)).toLowerCase())
  await app.db.run('UPDATE users SET totp = ?, codes = ? WHERE id = ?', key, JSON.stringify(spare.map(sha)), a.me.id); await auditPerson(a, 'two-step.on')
  return { codes: spare.map(s => `${s.slice(0, 4)}-${s.slice(4)}`) }
})
post('me/two-step/off', async a => {
  for (const o of await app.db.all('SELECT o.settings FROM org_members m JOIN orgs o ON o.id = m.org_id WHERE m.user_id = ?', a.me.id)) if (JSON.parse(o.settings).twoStep) no(403, 'required-by-organisation')
  await prove(a, await a.body()); await app.db.run('UPDATE users SET totp = NULL, codes = NULL WHERE id = ?', a.me.id); await auditPerson(a, 'two-step.off')
})
/** Everything the server holds about you, to take away. */
get('me/export', async a => ({
  made: new Date().toISOString(), account: await app.db.get('SELECT id, email, name, color, created, verified FROM users WHERE id = ?', a.me.id), organisations: await belongs.orgs(a.me.id), spaces: await belongs.spaces(a.me.id),
  sessions: await app.db.all('SELECT created, seen, device, ip FROM sessions WHERE user_id = ?', a.me.id), history: await app.db.all('SELECT at, action, target, ip FROM audit WHERE actor = ? ORDER BY at', a.me.id),
}))
post('me/delete', async a => {
  await prove(a, await a.body())
  for (const s of await app.db.all<{ space_id: string; n: number; others: number }>("SELECT m.space_id, (SELECT COUNT(*) FROM members x WHERE x.space_id = m.space_id AND x.role = 'owner') AS n, (SELECT COUNT(*) FROM members y WHERE y.space_id = m.space_id) AS others FROM members m WHERE m.user_id = ? AND m.role = 'owner'", a.me.id)) {
    if (s.n > 1) continue
    if (s.others > 1) no(409, 'last-owner') // hand it to someone first
    await app.db.run('DELETE FROM spaces WHERE id = ? AND org_id IS NULL', s.space_id)
  }
  if (await app.db.get("SELECT 1 AS x FROM org_members m WHERE m.user_id = ? AND m.role = 'owner' AND (SELECT COUNT(*) FROM org_members o WHERE o.org_id = m.org_id AND o.role = 'owner') = 1 AND (SELECT COUNT(*) FROM org_members p WHERE p.org_id = m.org_id) > 1", a.me.id)) no(409, 'last-owner')
  await auditPerson(a, 'account.deleted'); await app.db.run('DELETE FROM users WHERE id = ?', a.me.id); live.dropUser(a.me.id)
})

// ---------- passkeys: your fingerprint, face or security key ----------

const site = (a: Ask) => { const u = new URL(String(a.req.headers.origin ?? appUrl(a))), want = config.url ? new URL(config.url) : u; return { id: want.hostname, origin: config.url ? want.origin : u.origin } }
get('me/passkeys', a => app.db.all('SELECT id, name, created, used FROM passkeys WHERE user_id = ? ORDER BY created', a.me.id))
del('me/passkeys/:id', async a => { if (!await app.db.run('DELETE FROM passkeys WHERE id = ? AND user_id = ?', a.params[0], a.me.id)) no(404, 'not-found'); await auditPerson(a, 'passkey.removed') })
post('me/passkeys/start', async a => {
  const had = await app.db.all('SELECT id, transports FROM passkeys WHERE user_id = ?', a.me.id)
  const o = await generateRegistrationOptions({ rpName: 'Desk', rpID: site(a).id, userName: a.me.email, userDisplayName: a.me.name, userID: new TextEncoder().encode(a.me.id), excludeCredentials: had.map(k => ({ id: k.id, transports: JSON.parse(k.transports ?? '[]') })), authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' } })
  return { options: o, ticket: await ticket('passkey-add', 10, a.me.id, { challenge: o.challenge }) }
})
post('me/passkeys', async a => {
  const b = await a.body(), t = await redeem<{ challenge: string }>('passkey-add', b.ticket), s = site(a); if (!t || t.user !== a.me.id) return no(401, 'start-again')
  const v = await verifyRegistrationResponse({ response: b.response, expectedChallenge: t.data.challenge, expectedOrigin: s.origin, expectedRPID: s.id, requireUserVerification: false }).catch(() => null)
  if (!v?.verified || !v.registrationInfo) return no(400, 'passkey-failed')
  const c = v.registrationInfo.credential
  await app.db.run('INSERT INTO passkeys (id, user_id, key, counter, transports, name, created) VALUES (?, ?, ?, ?, ?, ?, ?)', c.id, a.me.id, Buffer.from(c.publicKey).toString('base64'), c.counter, JSON.stringify(c.transports ?? []), String(b.name ?? '').slice(0, 40) || deviceOf(a.req.headers['user-agent']), Date.now()); await auditPerson(a, 'passkey.added')
})
open.post('auth/passkey/start', async a => { slow(`login:${a.ip}`, 60); const o = await generateAuthenticationOptions({ rpID: site(a).id, userVerification: 'preferred' }); return { options: o, ticket: await ticket('passkey-in', 10, null, { challenge: o.challenge }) } })
open.post('auth/passkey', async a => {
  slow(`login:${a.ip}`, 60)
  const b = await a.body(), t = await redeem<{ challenge: string }>('passkey-in', b.ticket), s = site(a), k = await app.db.get('SELECT p.id, p.key, p.counter, p.transports, u.id AS uid, u.email, u.name, u.color, u.off_at FROM passkeys p JOIN users u ON u.id = p.user_id WHERE p.id = ?', String(b.response?.id ?? ''))
  if (!t || !k || k.off_at) return no(401, 'passkey-failed')
  const v = await verifyAuthenticationResponse({ response: b.response, expectedChallenge: t.data.challenge, expectedOrigin: s.origin, expectedRPID: s.id, requireUserVerification: false, credential: { id: k.id, publicKey: new Uint8Array(Buffer.from(k.key, 'base64')), counter: k.counter, transports: JSON.parse(k.transports ?? '[]') } }).catch(() => null)
  if (!v?.verified) return no(401, 'passkey-failed')
  if (await ssoOnly(k.uid)) no(403, 'use-company-sign-in')
  await app.db.run('UPDATE passkeys SET counter = ?, used = ? WHERE id = ?', v.authenticationInfo.newCounter, Date.now(), k.id)
  const u: User = { id: k.uid, email: k.email, name: k.name, color: k.color }; await auditPerson({ ip: a.ip, me: u }, 'sign-in', { via: 'passkey' })
  return welcome(u, await newSession(u.id, a, 'passkey'))
})

/** Who may create an account: the server admin's choice, else DESK_SIGNUP. 'domains' also lets in these email domains. */
export async function joining(): Promise<{ mode: 'open' | 'invite' | 'domains'; domains: string[] }> {
  const r = await app.db.get<{ value: string }>("SELECT value FROM server_settings WHERE key = 'joining'")
  if (r) { try { const v = JSON.parse(r.value); if (['open', 'invite', 'domains'].includes(v.mode)) return { mode: v.mode, domains: Array.isArray(v.domains) ? v.domains : [] } } catch { /* fall through */ } }
  return { mode: config.signup === 'invite' ? 'invite' : 'open', domains: [] }
}
/** May this address create an account without an invitation? */
export async function mayJoin(email: string) { const j = await joining(); return j.mode === 'open' || (j.mode === 'domains' && j.domains.includes(email.split('@')[1]?.toLowerCase() ?? '')) }
