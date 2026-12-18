/*
 * Who can do what. Someone's role in a space is the best of: being invited, being in a team that has
 * it, and the organisation having opened it to everyone. Guests only ever get what they're invited to.
 * Every route and every live message asks here; nothing is decided in the browser.
 */
import { app } from './api'
import type { Sql } from './db'

export type Role = 'owner' | 'editor' | 'commenter' | 'viewer'
export type OrgRole = 'owner' | 'admin' | 'member' | 'guest'
export const RANK: Record<Role, number> = { viewer: 0, commenter: 1, editor: 2, owner: 3 }
export const ORG_RANK: Record<OrgRole, number> = { guest: 0, member: 1, admin: 2, owner: 3 }
export interface Settings {
  /** Everyone must have two-step sign-in or a passkey. */
  twoStep?: boolean
  /** Only the organisation's own sign-in. */
  ssoOnly?: boolean
  /** Outsiders may be invited. */
  guests?: boolean
  /** Who can make spaces for the organisation. */
  create?: 'members' | 'admins'
  /** Delete what's been in the drawer this many days. 0 is never. */
  keepDays?: number
  /** Nothing may be deleted at the moment. */
  hold?: boolean
  /** Starting points for new spaces, shared with everyone in the organisation. */
  templates?: SharedTemplate[]
}
export interface SharedTemplate { id: string; name: string; says: string; columns: string[]; fields: { name: string; type: string; options?: { id: string; name: string; color: number }[]; unit?: string }[]; mode?: 'team'; view?: string; examples: { t: string; c: number; d?: number }[]; by: string; at: number }
export const settingsOf = (s: string | null | undefined): Settings => { const base: Settings = { guests: true, create: 'members' }; try { return { ...base, ...JSON.parse(s ?? '{}') } } catch { return base } }

const best = (roles: (Role | null | undefined)[]): Role | null => roles.reduce<Role | null>((a, b) => (b && (!a || RANK[b] > RANK[a]) ? b : a), null)
/** Has someone done what their organisation asks before letting them in? */
export const safeEnough = async (userId: string, q: Sql) => !!await q.get('SELECT 1 AS x FROM users u WHERE u.id = ? AND (u.totp IS NOT NULL OR EXISTS (SELECT 1 FROM passkeys p WHERE p.user_id = u.id) OR EXISTS (SELECT 1 FROM identities i WHERE i.user_id = u.id))', userId)

export async function roleIn(spaceId: string, userId: string, q: Sql = app.db): Promise<Role | null> {
  const s = await q.get('SELECT s.org_id, s.org_role, o.settings, (SELECT role FROM members m WHERE m.space_id = s.id AND m.user_id = ?) AS direct, (SELECT role FROM org_members x WHERE x.org_id = s.org_id AND x.user_id = ?) AS org FROM spaces s LEFT JOIN orgs o ON o.id = s.org_id WHERE s.id = ?', userId, userId, spaceId)
  if (!s) return null
  if (!s.org_id) return s.direct
  if (!s.org) return null // left the organisation: everything that came with it is gone too
  if (settingsOf(s.settings).twoStep && !await safeEnough(userId, q)) return null
  const teams = await q.all<{ role: Role }>('SELECT st.role FROM space_teams st JOIN team_members tm ON tm.team_id = st.team_id WHERE st.space_id = ? AND tm.user_id = ?', spaceId, userId)
  return best([s.direct, ...teams.map(t => t.role), s.org !== 'guest' ? s.org_role : null])
}
export async function spacesOf(userId: string): Promise<{ id: string; name: string; role: Role; org: string | null }[]> {
  const rows = await app.db.all<{ id: string; name: string; org: string | null }>(`SELECT s.id, s.name, s.org_id AS org, s.created FROM spaces s WHERE s.id IN (
    SELECT space_id FROM members WHERE user_id = ?
    UNION SELECT st.space_id FROM space_teams st JOIN team_members tm ON tm.team_id = st.team_id WHERE tm.user_id = ?) ORDER BY s.created`, userId, userId)
  const out = []
  for (const r of rows) { const role = await roleIn(r.id, userId); if (role) out.push({ id: r.id, name: r.name, org: r.org, role }) }
  return out
}
export const orgRole = async (orgId: string, userId: string, q: Sql = app.db): Promise<OrgRole | null> => (await q.get<{ role: OrgRole }>('SELECT role FROM org_members WHERE org_id = ? AND user_id = ?', orgId, userId))?.role ?? null
export async function orgsOf(userId: string) {
  const rows = await app.db.all('SELECT o.id, o.name, o.settings, m.role FROM org_members m JOIN orgs o ON o.id = m.org_id WHERE m.user_id = ? ORDER BY m.joined', userId)
  const safe = rows.some(r => settingsOf(r.settings).twoStep) ? await safeEnough(userId, app.db) : true
  return rows.map(r => ({ id: r.id, name: r.name, role: r.role as OrgRole, ...(settingsOf(r.settings).twoStep && !safe ? { needs: 'two-step' } : {}) }))
}
/** Everyone who can open a space, with how they got in. */
export async function peopleIn(spaceId: string) {
  const s = await app.db.get('SELECT org_id, org_role FROM spaces WHERE id = ?', spaceId)
  if (!s) return []
  const all = new Map<string, { id: string; name: string; color: number; role: Role; via?: string }>()
  const take = (r: any, via?: string) => { const had = all.get(r.id); if (!had || RANK[r.role as Role] > RANK[had.role]) all.set(r.id, { id: r.id, name: r.name, color: r.color, role: r.role, ...(via ? { via } : {}) }) }
  for (const r of await app.db.all('SELECT u.id, u.name, u.color, m.role FROM members m JOIN users u ON u.id = m.user_id WHERE m.space_id = ? AND u.off_at IS NULL ORDER BY m.joined', spaceId)) take(r)
  if (s.org_id) {
    for (const r of await app.db.all('SELECT u.id, u.name, u.color, st.role, t.name AS team FROM space_teams st JOIN teams t ON t.id = st.team_id JOIN team_members tm ON tm.team_id = t.id JOIN users u ON u.id = tm.user_id WHERE st.space_id = ? AND u.off_at IS NULL', spaceId)) take(r, r.team)
    if (s.org_role) for (const r of await app.db.all("SELECT u.id, u.name, u.color FROM org_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = ? AND m.role <> 'guest' AND u.off_at IS NULL LIMIT 2000", s.org_id)) take({ ...r, role: s.org_role }, 'everyone')
    const still = new Set((await app.db.all<{ user_id: string }>('SELECT user_id FROM org_members WHERE org_id = ?', s.org_id)).map(x => x.user_id))
    for (const id of [...all.keys()]) if (!still.has(id)) all.delete(id)
  }
  return [...all.values()]
}
