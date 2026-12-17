/* Who did what, and when. Written by the server, only ever added to, and readable by an organisation's admins. */
import crypto from 'node:crypto'
import { app, type Ask, type User } from './api'

export async function audit(a: Pick<Ask, 'ip'> & { me: User | null }, org: string | null | undefined, action: string, target: string | null = null, detail: Record<string, unknown> = {}) {
  // Ids start with the time, so reading them in order is reading them in time.
  const at = Date.now(), id = at.toString(36).padStart(9, '0') + crypto.randomBytes(6).toString('hex')
  await app.db.run('INSERT INTO audit (id, org_id, at, actor, actor_name, action, target, detail, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', id, org ?? null, at, a.me?.id ?? null, a.me?.name ?? null, action, target, JSON.stringify(detail), a.ip)
}
/** Something about a person: it belongs in the record of every organisation they're in. */
export async function auditPerson(a: Pick<Ask, 'ip'> & { me: User | null }, action: string, detail: Record<string, unknown> = {}) {
  if (!a.me) return
  const orgs = await app.db.all<{ org_id: string }>('SELECT org_id FROM org_members WHERE user_id = ?', a.me.id)
  for (const o of orgs.length ? orgs : [{ org_id: null }]) await audit(a, o.org_id, action, a.me.id, detail)
}
