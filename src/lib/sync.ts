/*
 * Shared spaces: each one is a Yjs document on the Desk server ("space-<id>").
 * Local actions still run through the store; this module copies the entities they
 * changed into the document field by field (so two people editing different fields
 * of one card both win), and copies other people's changes back into the store.
 */
import { useSyncExternalStore } from 'react'
import * as Y from 'yjs'
import { RoomConn } from '../rooms/conn'
import { kvGet, kvSet } from './db'
import { api, getAuth, onAuth, refreshMe, type SpaceRef } from './auth'
import { applyRemote, emptyState, getState, liveSpaces, onChange, patchDirect, uid } from './store'
import type { ID, LogEvent, Space, State } from './types'

export type Role = SpaceRef['role']
export interface Member { id: string; name: string; color: number; role: Role }

const SPACE_FIELDS = ['name', 'color', 'kind', 'mode', 'roomId'] as const
type Table = 'columns' | 'cards' | 'sprints'
const TABLES: Table[] = ['columns', 'cards', 'sprints']
const eq = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)

// ---------- pure parts (unit-tested) ----------

export function snapshot(doc: Y.Doc) {
  const rows = (t: Table) => [...doc.getMap<Y.Map<unknown>>(t).values()].map(m => m.toJSON())
  return { meta: doc.getMap('space').toJSON() as Partial<Space>, columns: rows('columns'), cards: rows('cards'), sprints: rows('sprints'), events: doc.getArray<LogEvent>('events').toArray() }
}

/** Write what changed between prev and next for one space into its document. */
export function pushChanges(doc: Y.Doc, spaceId: ID, prev: State, next: State, by?: string) {
  doc.transact(() => {
    const nS = next.spaces.find(x => x.id === spaceId), pS = prev.spaces.find(x => x.id === spaceId)
    if (nS && nS !== pS) {
      const meta = doc.getMap('space')
      for (const f of SPACE_FIELDS) if (nS[f] !== undefined && !eq(meta.get(f), nS[f])) meta.set(f, nS[f])
    }
    for (const t of TABLES) {
      if (prev[t] === next[t]) continue
      const ymap = doc.getMap<Y.Map<unknown>>(t)
      const mine = (x: { spaceId: ID | null }) => x.spaceId === spaceId
      const pm = new Map((prev[t] as { id: ID; spaceId: ID | null }[]).filter(mine).map(x => [x.id, x]))
      const nm = new Map((next[t] as { id: ID; spaceId: ID | null }[]).filter(mine).map(x => [x.id, x]))
      for (const [id, n] of nm) {
        if (pm.get(id) === n) continue
        let m = ymap.get(id)
        if (!m) { m = new Y.Map(); ymap.set(id, m) }
        for (const [k, v] of Object.entries(n)) {
          if (v === undefined) { if (m.has(k)) m.delete(k) }
          else if (!eq(m.get(k), v)) m.set(k, v)
        }
      }
      for (const id of pm.keys()) if (!nm.has(id)) ymap.delete(id)
    }
    if (prev.events !== next.events) {
      const had = new Set(prev.events.map(e => e.id))
      const inSpace = (cid: ID | null) => !!cid && [...next.cards, ...prev.cards].some(c => c.id === cid && c.spaceId === spaceId)
      const fresh = next.events.filter(e => !had.has(e.id) && inSpace(e.cardId)).map(e => ({ ...e, by: e.by ?? by }))
      if (fresh.length) doc.getArray<LogEvent>('events').push(fresh)
    }
  }, 'local')
}

const sameRow = (a: Record<string, unknown>, b: Record<string, unknown>) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)].filter(k => a[k] !== undefined || b[k] !== undefined))
  for (const k of keys) if (!eq(a[k], b[k])) return false
  return true
}

/** The store with one space's entities replaced by the document's. Unchanged rows keep their identity. */
export function mergeSnapshot(s: State, spaceId: ID, snap: ReturnType<typeof snapshot>): State {
  const out: State = { ...s }
  const local = s.spaces.find(x => x.id === spaceId)
  const meta = Object.fromEntries(SPACE_FIELDS.filter(f => snap.meta[f] !== undefined).map(f => [f, snap.meta[f]]))
  if (!local) {
    out.spaces = [...s.spaces, { id: spaceId, name: 'Shared space', color: 5, order: (liveSpaces(s).at(-1)?.order ?? -1) + 1, createdAt: Date.now(), archivedAt: null, shared: true, ...meta }]
  } else if (!sameRow(local as unknown as Record<string, unknown>, { ...local, ...meta })) {
    out.spaces = s.spaces.map(x => (x.id === spaceId ? { ...x, ...meta } : x))
  }
  for (const t of TABLES) {
    const old = new Map((s[t] as { id: ID; spaceId: ID | null }[]).map(x => [x.id, x]))
    const incoming = (snap[t] as { id: ID; spaceId: ID | null }[]).filter(x => x && x.id && x.spaceId === spaceId)
    const rows = incoming.map(x => { const o = old.get(x.id); return o && sameRow(o as never, x as never) ? o : x })
    const kept = (s[t] as { spaceId: ID | null }[]).filter(x => x.spaceId !== spaceId)
    const before = (s[t] as { spaceId: ID | null }[]).filter(x => x.spaceId === spaceId)
    if (before.length !== rows.length || rows.some((r, i) => r !== before[i])) (out as Record<Table, unknown>)[t] = [...kept, ...rows]
  }
  const have = new Set(s.events.map(e => e.id))
  const add = snap.events.filter(e => e && !have.has(e.id))
  if (add.length) out.events = [...s.events, ...add].sort((a, b) => a.at - b.at).slice(-5000)
  return out
}

// ---------- live connections ----------

const subs = new Set<() => void>()
let v = 0
const bump = () => { v++; subs.forEach(f => f()) }
export const useSync = () => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => v, () => v)
/** The UI sets this to show messages (toasts). */
export const syncUi = { notice: (_msg: string) => {} }

const roles = new Map<ID, Role>()
const members = new Map<ID, Member[]>()
const pendingSeed = new Set<ID>()
const syncs = new Map<ID, SpaceSync>()
export const roleOf = (id: ID) => roles.get(id) ?? null
export const membersOf = (id: ID) => members.get(id) ?? []
export const syncOf = (id: ID) => syncs.get(id)

class SpaceSync {
  conn: RoomConn
  ready = false
  private saveT: ReturnType<typeof setTimeout> | undefined
  private pullQueued = false
  private lastMembers = 0
  constructor(public id: ID, token: string, seed: boolean) {
    this.conn = new RoomConn(`space-${id}`, token, false)
    const doc = this.conn.doc
    doc.on('update', (_u: Uint8Array, origin: unknown) => {
      clearTimeout(this.saveT)
      this.saveT = setTimeout(() => kvSet(`ydoc:${id}`, Y.encodeStateAsUpdate(doc)), 400)
      if (origin !== 'local' && this.ready) this.pull()
    })
    this.conn.subscribe(() => {
      bump()
      // Someone we don't know yet is here (they just joined): refresh the member list.
      const known = new Set(membersOf(id).map(m => m.id))
      if (this.viewers().some(u => !known.has(u.id)) && Date.now() - this.lastMembers > 3000) { this.lastMembers = Date.now(); loadMembers(id) }
    })
    this.conn.onClose = () => recheckSoon()
    kvGet(`ydoc:${id}`).then(buf => {
      if (buf) Y.applyUpdate(doc, buf, 'persist')
      this.ready = true
      if (seed) pushChanges(doc, id, emptyState(), getState(), getAuth()?.user.id)
      else if (buf) this.pull()
      const a = getAuth()
      if (a) this.conn.awareness.setLocalState({ user: { id: a.user.id, name: a.user.name, color: a.user.color } })
      this.conn.start()
      loadMembers(id)
      bump()
    })
  }
  pull() {
    if (this.pullQueued) return
    this.pullQueued = true
    queueMicrotask(() => { this.pullQueued = false; applyRemote(mergeSnapshot(getState(), this.id, snapshot(this.conn.doc))) })
  }
  local(prev: State, next: State) {
    if (!this.ready) return
    // Linear time: anything in one list but not the other changed, and belongs to this space if its id/spaceId matches.
    const touched = (['spaces', 'columns', 'cards', 'sprints'] as const).some(t => {
      if (prev[t] === next[t]) return false
      const mine = (x: { id: ID; spaceId?: ID | null }) => (t === 'spaces' ? x.id : x.spaceId) === this.id
      const p = new Set<unknown>(prev[t]), n = new Set<unknown>(next[t])
      return (next[t] as { id: ID; spaceId?: ID | null }[]).some(x => !p.has(x) && mine(x)) || (prev[t] as { id: ID; spaceId?: ID | null }[]).some(x => !n.has(x) && mine(x))
    })
    if (!touched) return
    if (roles.get(this.id) === 'viewer') {
      this.pull() // put the shared version back
      syncUi.notice('View only')
      return
    }
    pushChanges(this.conn.doc, this.id, prev, next, getAuth()?.user.id)
  }
  viewers(): Member[] {
    const me = getAuth()?.user.id
    const seen = new Map<string, Member>()
    this.conn.awareness.getStates().forEach(s => { const u = s?.user; if (u && u.id !== me) seen.set(u.id, { ...u, role: roles.get(this.id) ?? 'viewer' }) })
    return [...seen.values()]
  }
  /** Who else has this card open right now. */
  on(card: ID): Member[] {
    const me = getAuth()?.user.id, seen = new Map<string, Member>()
    this.conn.awareness.getStates().forEach(s => { const u = s?.user; if (u && u.id !== me && s.card === card) seen.set(u.id, { ...u, role: 'viewer' }) })
    return [...seen.values()]
  }
  /** Tell the others which card you have open. */
  look(card: ID | null) { const a = this.conn.awareness; if (a.getLocalState()) a.setLocalStateField('card', card) }
  stop() { this.conn.destroy() }
}

async function loadMembers(id: ID) {
  try { members.set(id, await api<Member[]>(`spaces/${id}/members`)); bump() } catch { /* offline: keep the last list */ }
}

function reconcile() {
  const a = getAuth()
  const want = new Set(a ? getState().spaces.filter(x => x.shared && !x.archivedAt && roles.has(x.id)).map(x => x.id) : [])
  for (const [id, s] of syncs) if (!want.has(id)) { s.stop(); syncs.delete(id) }
  for (const id of want) if (!syncs.has(id)) { syncs.set(id, new SpaceSync(id, a!.token, pendingSeed.has(id))); pendingSeed.delete(id) }
  bump()
}

let lastCheck = 0
/** After a dropped connection, re-check access (at most every 5 s), so removals take effect quickly. */
function recheckSoon() { if (Date.now() - lastCheck > 5000) { lastCheck = Date.now(); setTimeout(refreshSpaces, 300) } }

let checking = false
/** Ask the server which shared spaces this account belongs to, and line the device up with that. */
export async function refreshSpaces() {
  if (checking || !getAuth()) { if (!getAuth()) reconcile(); return }
  checking = true
  try {
    const list = await refreshMe()
    roles.clear(); list.forEach(x => roles.set(x.id, x.role))
    let s = getState(), changed = false
    for (const x of list) if (!s.spaces.some(y => y.id === x.id)) {
      s = { ...s, spaces: [...s.spaces, { id: x.id, name: x.name, color: 5, order: (liveSpaces(s).at(-1)?.order ?? -1) + 1, createdAt: Date.now(), archivedAt: null, shared: true }] }; changed = true
    }
    for (const x of s.spaces) if (x.shared && !roles.has(x.id)) {
      s = { ...s, spaces: s.spaces.map(y => (y.id === x.id ? { ...y, shared: false } : y)) }; changed = true
      syncUi.notice(`Removed from “${x.name}”. A copy stays here.`)
    }
    if (changed) patchDirect(s)
  } catch { /* offline: keep what we know */ }
  checking = false
  reconcile()
}

export function startSync() {
  onChange((prev, next, source) => {
    if (source === 'remote') return
    for (const s of syncs.values()) s.local(prev, next)
    if (prev.spaces !== next.spaces) reconcile()
  })
  onAuth(() => { if (!getAuth()) { roles.clear(); reconcile() } else refreshSpaces() })
  refreshSpaces()
  setInterval(() => { if (getAuth() && document.visibilityState === 'visible') refreshSpaces() }, 60_000)
}

// ---------- comments on shared cards ----------

export interface Comment { id: ID; card: ID; by: ID; name: string; color: number; text: string; at: number }
/** Comments live only in the shared document, one entry each, so two people writing at once both keep theirs. */
const commentMap = (doc: Y.Doc) => doc.getMap<Comment>('comments')
export const commentsIn = (doc: Y.Doc, card: ID) => [...commentMap(doc).values()].filter(c => c.card === card).sort((a, b) => a.at - b.at)
export function writeComment(doc: Y.Doc, card: ID, u: { id: ID; name: string; color: number }, text: string, at = Date.now()) {
  const t = text.trim().slice(0, 2000)
  if (!t) return
  const c: Comment = { id: uid(), card, by: u.id, name: u.name, color: u.color, text: t, at }
  commentMap(doc).set(c.id, c)
}
export const removeComment = (doc: Y.Doc, id: ID) => commentMap(doc).delete(id)

// ---------- actions the UI calls ----------

export async function shareSpace(id: ID) {
  const sp = getState().spaces.find(x => x.id === id)
  if (!sp) return
  const r = await api<{ role: Role }>('spaces', 'POST', { id, name: sp.name })
  roles.set(id, r.role)
  pendingSeed.add(id)
  patchDirect({ ...getState(), spaces: getState().spaces.map(x => (x.id === id ? { ...x, shared: true } : x)) })
}

export async function joinInvite(token: string): Promise<{ id: ID; name: string }> {
  const r = await api<{ id: ID; name: string; role: Role }>('invites/accept', 'POST', { token })
  roles.set(r.id, r.role)
  const s = getState()
  if (!s.spaces.some(x => x.id === r.id)) patchDirect({ ...s, spaces: [...s.spaces, { id: r.id, name: r.name, color: 5, order: (liveSpaces(s).at(-1)?.order ?? -1) + 1, createdAt: Date.now(), archivedAt: null, shared: true }] })
  else patchDirect({ ...s, spaces: s.spaces.map(x => (x.id === r.id ? { ...x, shared: true, archivedAt: null } : x)) })
  reconcile()
  return r
}

export async function createInvite(id: ID, role: 'editor' | 'viewer') {
  const r = await api<{ token: string }>(`spaces/${id}/invites`, 'POST', { role })
  return `${location.origin}${location.pathname}#join-${r.token}`
}

export async function setMemberRole(id: ID, userId: string, role: Role) { await api(`spaces/${id}/members/${userId}`, 'PATCH', { role }); await loadMembers(id) }
export async function removeMember(id: ID, userId: string) { await api(`spaces/${id}/members/${userId}`, 'DELETE'); await loadMembers(id) }

/** Leave a shared space: it disappears from this device. */
export async function leaveSpace(id: ID) {
  await api(`spaces/${id}/members/${getAuth()!.user.id}`, 'DELETE')
  roles.delete(id)
  const s = getState()
  patchDirect({ ...s, spaces: s.spaces.filter(x => x.id !== id), columns: s.columns.filter(c => c.spaceId !== id), cards: s.cards.filter(c => c.spaceId !== id), sprints: s.sprints.filter(x => x.spaceId !== id) })
}

export { loadMembers }
