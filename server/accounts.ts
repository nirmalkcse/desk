/*
 * Accounts, sessions, shared-space membership and invites, in SQLite (built into Node).
 * Every space route checks membership first (no IDOR), tokens are stored only as hashes,
 * and passwords are scrypt-hashed with a per-user salt.
 */
import { DatabaseSync } from 'node:sqlite'
import crypto from 'node:crypto'
import { promisify } from 'node:util'
import fs from 'node:fs'
import path from 'node:path'
import { config } from './config'
import { bearer, clientIp, json as send, tooMany, type Req, type Res } from './http'
import { hasDoc } from './live'

export type Role = 'owner' | 'editor' | 'viewer'
/** Set by the server: drop live connections when someone's access to a space changes. */
export const hooks = { memberChanged: (_spaceId: string, _userId: string) => {} }
const RANK: Record<Role, number> = { viewer: 0, editor: 1, owner: 2 }
fs.mkdirSync(path.dirname(config.db), { recursive: true })
const db = new DatabaseSync(config.db)
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, color INTEGER NOT NULL DEFAULT 5, pass TEXT NOT NULL, created INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created INTEGER NOT NULL, seen INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
  CREATE TABLE IF NOT EXISTS spaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS members (space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('owner','editor','viewer')), joined INTEGER NOT NULL, PRIMARY KEY (space_id, user_id));
  CREATE INDEX IF NOT EXISTS members_user ON members(user_id);
  CREATE TABLE IF NOT EXISTS invites (hash TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE, role TEXT NOT NULL CHECK (role IN ('editor','viewer')),
    created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created INTEGER NOT NULL, expires INTEGER NOT NULL);
`)

const SESSION_DAYS = 60, INVITE_DAYS = 7
const sha = (t: string) => crypto.createHash('sha256').update(t).digest('hex')
const token = () => crypto.randomBytes(24).toString('base64url')
export const SPACE_ID = /^[a-z0-9-]{6,48}$/
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/

// Hashing is slow on purpose; it runs off the main thread so one sign-in never holds everyone else up.
const scrypt = promisify(crypto.scrypt) as (p: string, salt: Buffer, n: number) => Promise<Buffer>
async function hashPass(p: string) {
  const salt = crypto.randomBytes(16)
  return `scrypt$${salt.toString('base64')}$${(await scrypt(p, salt, 64)).toString('base64')}`
}
const NOBODY = `scrypt$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(64).toString('base64')}`
async function checkPass(p: string, stored: string) {
  const [, salt, hash] = stored.split('$')
  const a = await scrypt(p, Buffer.from(salt, 'base64'), 64), b = Buffer.from(hash, 'base64')
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

interface User { id: string; email: string; name: string; color: number }
const publicUser = (u: User) => ({ id: u.id, name: u.name, color: u.color, email: u.email })

function newSession(userId: string) {
  const t = token(), now = Date.now()
  db.prepare('INSERT INTO sessions (hash, user_id, created, seen) VALUES (?, ?, ?, ?)').run(sha(t), userId, now, now)
  return t
}

/** The signed-in user for a bearer token, or null. Expired sessions are removed. */
export function userFor(t: string | null | undefined): User | null {
  if (!t || t.length > 100) return null
  const row = db.prepare('SELECT u.id, u.email, u.name, u.color, s.seen FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.hash = ?').get(sha(t)) as (User & { seen: number }) | undefined
  if (!row) return null
  if (Date.now() - row.seen > SESSION_DAYS * 86400_000) { db.prepare('DELETE FROM sessions WHERE hash = ?').run(sha(t)); return null }
  if (Date.now() - row.seen > 3600_000) db.prepare('UPDATE sessions SET seen = ? WHERE hash = ?').run(Date.now(), sha(t))
  return { id: row.id, email: row.email, name: row.name, color: row.color }
}

export function roleIn(spaceId: string, userId: string): Role | null {
  const r = db.prepare('SELECT role FROM members WHERE space_id = ? AND user_id = ?').get(spaceId, userId) as { role: Role } | undefined
  return r?.role ?? null
}

const slowDown = (key: string, max = 10) => tooMany(key, max)

function spacesOf(userId: string) {
  return db.prepare('SELECT s.id, s.name, m.role FROM members m JOIN spaces s ON s.id = m.space_id WHERE m.user_id = ? ORDER BY m.joined').all(userId)
}

/**
 * Handles /api/auth/*, /api/me, /api/spaces/*, /api/invites/*. Returns false if the path isn't ours.
 */
export async function accountRoutes(req: Req, res: Res, url: URL, readBody: () => Promise<any>): Promise<boolean> {
  const p = url.pathname, m = req.method
  if (!/^\/api\/(auth|me|spaces|invites)(\/|$)/.test(p)) return false
  const ip = clientIp(req)

  if (p === '/api/auth/signup' && m === 'POST') {
    // Per address, generous enough for a class signing up together on campus Wi-Fi (one shared address).
    if (slowDown(`signup:${ip}`, 30)) return send(res, 429, { error: 'slow-down' }), true
    const b = await readBody()
    const email = String(b.email ?? '').trim().toLowerCase(), name = String(b.name ?? '').trim().slice(0, 40), pass = String(b.password ?? '')
    if (!EMAIL.test(email)) return send(res, 400, { error: 'bad-email' }), true
    if (!name) return send(res, 400, { error: 'bad-name' }), true
    if (pass.length < 8 || pass.length > 200) return send(res, 400, { error: 'weak-password' }), true
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) return send(res, 409, { error: 'email-taken' }), true
    const u: User = { id: crypto.randomUUID(), email, name, color: Number.isInteger(b.color) && b.color >= 0 && b.color < 8 ? b.color : 5 }
    db.prepare('INSERT INTO users (id, email, name, color, pass, created) VALUES (?, ?, ?, ?, ?, ?)').run(u.id, u.email, u.name, u.color, await hashPass(pass), Date.now())
    return send(res, 201, { token: newSession(u.id), user: publicUser(u), spaces: [] }), true
  }
  if (p === '/api/auth/login' && m === 'POST') {
    const b = await readBody()
    const email = String(b.email ?? '').trim().toLowerCase()
    // Guessing is limited per account (10/min); the per-address limit only stops floods.
    if (slowDown(`login:${ip}`, 60) || slowDown(`login:${email}`, 10)) return send(res, 429, { error: 'slow-down' }), true
    const row = db.prepare('SELECT id, email, name, color, pass FROM users WHERE email = ?').get(email) as (User & { pass: string }) | undefined
    // Same answer, in the same time, for unknown email and wrong password.
    const right = await checkPass(String(b.password ?? '').slice(0, 200), row?.pass ?? NOBODY)
    if (!row || !right) return send(res, 401, { error: 'wrong-login' }), true
    return send(res, 200, { token: newSession(row.id), user: publicUser(row), spaces: spacesOf(row.id) }), true
  }

  const t = bearer(req)
  const me = userFor(t)
  if (!me) return send(res, 401, { error: 'signed-out' }), true

  if (p === '/api/auth/logout' && m === 'POST') { db.prepare('DELETE FROM sessions WHERE hash = ?').run(sha(t!)); return send(res, 200, { ok: true }), true }
  if (p === '/api/me' && m === 'GET') return send(res, 200, { user: publicUser(me), spaces: spacesOf(me.id) }), true
  if (p === '/api/me' && m === 'PATCH') {
    const b = await readBody()
    const name = b.name != null ? String(b.name).trim().slice(0, 40) : me.name
    const color = Number.isInteger(b.color) && b.color >= 0 && b.color < 8 ? b.color : me.color
    if (!name) return send(res, 400, { error: 'bad-name' }), true
    db.prepare('UPDATE users SET name = ?, color = ? WHERE id = ?').run(name, color, me.id)
    return send(res, 200, { user: publicUser({ ...me, name, color }) }), true
  }

  // Register a local space as shared; the creator becomes its owner.
  if (p === '/api/spaces' && m === 'POST') {
    const b = await readBody()
    const id = String(b.id ?? ''), name = String(b.name ?? '').trim().slice(0, 60) || 'Shared space'
    if (!SPACE_ID.test(id)) return send(res, 400, { error: 'bad-id' }), true
    const exists = db.prepare('SELECT 1 FROM spaces WHERE id = ?').get(id)
    if (exists) return roleIn(id, me.id) ? (send(res, 200, { id, name, role: roleIn(id, me.id) }), true) : (send(res, 409, { error: 'taken' }), true)
    // Something is already saved under this name but nobody owns it (a lost database, say): it isn't up for grabs.
    if (hasDoc(`space-${id}`)) return send(res, 409, { error: 'taken' }), true
    db.prepare('INSERT INTO spaces (id, name, created) VALUES (?, ?, ?)').run(id, name, Date.now())
    db.prepare('INSERT INTO members (space_id, user_id, role, joined) VALUES (?, ?, ?, ?)').run(id, me.id, 'owner', Date.now())
    return send(res, 201, { id, name, role: 'owner' }), true
  }

  if (p === '/api/invites/accept' && m === 'POST') {
    const b = await readBody()
    if (slowDown(`invite:${ip}`, 20)) return send(res, 429, { error: 'slow-down' }), true
    const inv = db.prepare('SELECT space_id, role, expires FROM invites WHERE hash = ?').get(sha(String(b.token ?? ''))) as { space_id: string; role: Role; expires: number } | undefined
    if (!inv || inv.expires < Date.now()) return send(res, 404, { error: 'invite-invalid' }), true
    const cur = roleIn(inv.space_id, me.id)
    if (!cur) db.prepare('INSERT INTO members (space_id, user_id, role, joined) VALUES (?, ?, ?, ?)').run(inv.space_id, me.id, inv.role, Date.now())
    else if (RANK[inv.role] > RANK[cur]) db.prepare('UPDATE members SET role = ? WHERE space_id = ? AND user_id = ?').run(inv.role, inv.space_id, me.id)
    const sp = db.prepare('SELECT id, name FROM spaces WHERE id = ?').get(inv.space_id) as { id: string; name: string }
    return send(res, 200, { ...sp, role: roleIn(sp.id, me.id) }), true
  }

  const sm = /^\/api\/spaces\/([^/]+)(\/members(?:\/([^/]+))?|\/invites)?$/.exec(p)
  if (sm) {
    const [, id, sub, target] = sm
    const role = SPACE_ID.test(id) ? roleIn(id, me.id) : null
    if (!role) return send(res, 404, { error: 'not-found' }), true // same answer whether it exists or not
    if (sub === '/members' && m === 'GET') {
      return send(res, 200, db.prepare('SELECT u.id, u.name, u.color, m.role FROM members m JOIN users u ON u.id = m.user_id WHERE m.space_id = ? ORDER BY m.joined').all(id)), true
    }
    if (sub === '/invites' && m === 'POST') {
      const b = await readBody()
      const want: Role = b.role === 'viewer' ? 'viewer' : 'editor'
      if (RANK[role] < RANK.editor || RANK[want] > RANK[role]) return send(res, 403, { error: 'forbidden' }), true
      const tk = token()
      db.prepare('INSERT INTO invites (hash, space_id, role, created_by, created, expires) VALUES (?, ?, ?, ?, ?, ?)').run(sha(tk), id, want, me.id, Date.now(), Date.now() + INVITE_DAYS * 86400_000)
      return send(res, 201, { token: tk, role: want, expiresInDays: INVITE_DAYS }), true
    }
    if (sub?.startsWith('/members/') && target) {
      const theirs = roleIn(id, target)
      if (!theirs) return send(res, 404, { error: 'not-found' }), true
      const owners = (db.prepare("SELECT COUNT(*) n FROM members WHERE space_id = ? AND role = 'owner'").get(id) as { n: number }).n
      if (m === 'DELETE') {
        if (target !== me.id && role !== 'owner') return send(res, 403, { error: 'forbidden' }), true
        if (theirs === 'owner' && owners === 1) return send(res, 409, { error: 'last-owner' }), true
        db.prepare('DELETE FROM members WHERE space_id = ? AND user_id = ?').run(id, target)
        hooks.memberChanged(id, target)
        return send(res, 200, { ok: true }), true
      }
      if (m === 'PATCH') {
        const b = await readBody()
        const next = b.role as Role
        if (role !== 'owner' || !(next in RANK)) return send(res, 403, { error: 'forbidden' }), true
        if (theirs === 'owner' && next !== 'owner' && owners === 1) return send(res, 409, { error: 'last-owner' }), true
        db.prepare('UPDATE members SET role = ? WHERE space_id = ? AND user_id = ?').run(next, id, target)
        hooks.memberChanged(id, target)
        return send(res, 200, { ok: true }), true
      }
    }
  }
  return send(res, 404, { error: 'not-found' }), true
}

/** Can we still read the database? */
export function healthy() { try { return (db.prepare('SELECT 1 AS ok').get() as { ok: number }).ok === 1 } catch { return false } }
