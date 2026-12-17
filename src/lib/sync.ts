/*
 * Shared spaces, from this side. Local actions run through the store as always; whatever they changed
 * in a shared space is sent to the Desk server, field by field, and other people's changes come back
 * the same way. One connection carries every space.
 *
 * Offline is normal: what you do is kept on this device and sent when you're back. Until the server
 * has answered for a field you changed, your version of it is the one you see, so nothing jumps back
 * under your hands.
 */
import { useSyncExternalStore } from 'react'
import { clean, differs, mayComment, put as fill, type Change, type Kind, type Row, type SentEvent } from './rows'
import { kvAll, kvDel, kvGet, kvSet } from './db'
import { api, getAuth, onAuth, refreshMe, type OrgRef, type SpaceRef } from './auth'
import { addedEvents, applyDelta, flush, getState, liveSpaces, onChange, patchDirect, uid, type Delta } from './store'
import { cardById, cardsOf } from './find'
import { wsUrl } from './server'
import { shareFiles } from './files'
import type { Card, Column, ID, LogEvent, Space, Sprint, State, Thing } from './types'

export type Role = SpaceRef['role']
export interface Member { id: string; name: string; color: number; role: Role; /** How they got in, if not invited by name: a team, or everyone. */ via?: string }
export interface Comment { id: ID; card: ID; by: ID; name: string; color: number; text: string; at: number; edited?: number | null }
interface Who { sid: string; id: string; name: string; color: number; card: string | null; call: boolean }
type Table = 'columns' | 'cards' | 'sprints' | 'things'
const TABLES: Table[] = ['columns', 'cards', 'sprints', 'things']
const SPACE_FIELDS = ['name', 'color', 'kind', 'mode', 'roomId', 'fields', 'key'] as const

// ---------- pure parts (unit-tested) ----------

/** What a local change means for one space: the changes to send. */
export function changesFor(space: ID, d: Delta): Change[] {
  const out: Change[] = []
  for (const [was, now] of d.spaces) if (now?.id === space && was) { const set = differs('space', was, now); if (set) out.push({ k: 'space', id: space, set }) }
  for (const t of TABLES) for (const [was, now] of d[t] as [Card | null, Card | null][]) {
    const had = was?.spaceId === space, has = now?.spaceId === space
    if (has) { const set = differs(t, had ? was : null, now!); if (set) out.push({ k: t, id: now!.id, set }) } else if (had) out.push({ k: t, id: was!.id, gone: true })
  }
  return out
}
/** Everything in a space, as if it were all new: for sharing it the first time. */
export function everything(s: State, space: ID): Change[] {
  const sp = s.spaces.find(x => x.id === space), all = (k: Kind, l: { id: ID; spaceId: ID | null }[]) => l.filter(x => x.spaceId === space).map(x => ({ k, id: x.id, set: differs(k, null, x)! }))
  return [...(sp ? [{ k: 'space' as const, id: space, set: differs('space', null, sp)! }] : []), ...all('columns', s.columns), ...all('sprints', s.sprints), ...all('things', s.things), ...all('cards', s.cards)]
}
/** Two changes to the same thing, one after the other, as one. */
export function joined(a: Change | undefined, b: Change): Change { return !a || b.gone || a.gone ? b : { k: b.k, id: b.id, set: { ...a.set, ...b.set } } }

const BLANK: Record<Table, object> = {
  cards: { columnId: null, title: '', notes: '', due: null, time: null, labels: [], checklist: [], order: 0, createdAt: 0, updatedAt: 0, doneAt: null, archivedAt: null },
  columns: { name: '', order: 0, done: false }, sprints: { name: '', goal: '', start: '', end: '', status: 'planned' }, things: { name: '', type: 'goal', order: 0, createdAt: 0, updatedAt: 0, data: {} },
}

/** Other people's changes, as a change to the store. `mine` says which fields are waiting to be sent, and stay as they are. */
export function incoming(s: State, space: ID, rows: Row[], changes: Change[], mine: (k: Kind, id: ID) => Set<string> | null | 'all'): Partial<Delta> {
  const d: Partial<Delta> = {}, now = new Map<string, any>()
  const at = (t: Table, id: ID) => { const k = t + id; return now.has(k) ? now.get(k) : t === 'cards' ? cardById(s, id) ?? null : (s[t] as { id: ID }[]).find(x => x.id === id) ?? null }
  const put = (t: Table, id: ID, v: object | null) => { const k = t + id; if (!now.has(k)) (d[t] ??= [] as never).push([at(t, id), null] as never); now.set(k, v) }
  let sp: Space | undefined
  const take = (k: Kind, id: ID, set: Record<string, unknown> | null, whole: boolean) => {
    if (k === 'comments') return
    const keep = mine(k, id)
    if (k === 'space') {
      const was = sp ?? s.spaces.find(x => x.id === space); if (!was || !set) return
      const next = { ...was } as Record<string, unknown>; for (const f of SPACE_FIELDS) if (f in set && !(keep instanceof Set && keep.has(f))) next[f] = set[f]
      sp = next as unknown as Space; return
    }
    const t = k as Table, was = at(t, id)
    if (!set) { if (keep !== 'all' && !(keep && keep.size) && was?.spaceId === space) put(t, id, null); return }
    if (keep === 'all') return // deleted here, and that's on its way
    if (!was && !whole && !('id' in set)) return
    const fresh = { ...(was?.spaceId === space ? was : { ...BLANK[t], id, spaceId: space }) } as Record<string, unknown>
    let any = !was || was.spaceId !== space
    if (t === 'things' && Object.keys(set).some(f => f === 'data' || f.startsWith('d:'))) {
      // Parts of it that are waiting to be sent stay as they are here.
      if (!keep?.has('data')) { const now = fill(fresh, Object.fromEntries(Object.entries(set).filter(([f]) => f === 'data' || (f.startsWith('d:') && !keep?.has(f))))), had = fresh.data as Record<string, any>; const back: Record<string, unknown> = {}; if ('data' in set) for (const f of keep ?? []) if (f.startsWith('d:')) { const [a, b] = f.slice(2).split(/\/(.*)/s); back[f] = (b === undefined ? had?.[a] : had?.[a]?.[b]) ?? null }
        const data = fill(now, back).data; if (JSON.stringify(data) !== JSON.stringify(had)) { fresh.data = data; any = true } }
    }
    for (const [f, v] of Object.entries(set)) if (!f.startsWith('d:') && !(t === 'things' && f === 'data') && !keep?.has(f) && !(fresh[f] === v || JSON.stringify(fresh[f] ?? null) === JSON.stringify(v))) { fresh[f] = v; any = true }
    if (any) put(t, id, fresh)
  }
  for (const r of rows) take(r.k, r.id, r.data, true)
  for (const c of changes) take(c.k, c.id, c.gone ? null : c.set ?? {}, false)
  for (const t of TABLES) for (const p of (d[t] ?? []) as [any, any][]) p[1] = now.get(t + (p[0]?.id ?? ''))
  // Pairs that began as nothing: fill in what they became.
  for (const t of TABLES) { const known = new Set(((d[t] ?? []) as [any, any][]).filter(p => p[0]).map(p => t + p[0].id)), added = [...now].filter(([k, v]) => k.startsWith(t) && !known.has(k) && v).map(([, v]) => [null, v]); if (d[t]) d[t] = [...(d[t] as [any, any][]).filter(p => p[0]), ...added] as never }
  const was = s.spaces.find(x => x.id === space); if (sp && was && JSON.stringify(sp) !== JSON.stringify(was)) d.spaces = [[was, sp]]
  return d
}

// ---------- telling the screen ----------

const subs = new Set<() => void>()
let v = 0, queued = false
const bump = () => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; v++; subs.forEach(f => f()) }) }
const listen = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const useSync = () => useSyncExternalStore(listen, () => v, () => v)
/** The UI sets this to show messages (toasts). */
export const syncUi = { notice: (_msg: string) => {} }
/** Things the server mentions that aren't about a space (a new notification, say). */
export const hears = new Map<string, (m: any) => void>()

const roles = new Map<ID, Role>(), orgOfSpace = new Map<ID, string | null>(), members = new Map<ID, Member[]>(), seeds = new Set<ID>(), syncs = new Map<ID, SpaceSync>()
let orgs: OrgRef[] = []
export const roleOf = (id: ID) => roles.get(id) ?? null
/** May you change things here? Always, in a space that's only yours. */
export const canEdit = (id: ID) => { const r = roles.get(id); return !r || r === 'owner' || r === 'editor' }
/** May you comment, answer, and say yes? */
export const canSay = (id: ID) => roles.get(id) !== 'viewer'
export const orgOf = (id: ID) => orgs.find(o => o.id === orgOfSpace.get(id)) ?? null
export const membersOf = (id: ID) => members.get(id) ?? []
export const syncOf = (id: ID) => syncs.get(id)
export const myOrgs = () => orgs

// ---------- one connection ----------

type Status = 'connecting' | 'online' | 'offline'
const line = {
  ws: null as WebSocket | null, sid: '', status: 'connecting' as Status, fails: 0, retry: undefined as ReturnType<typeof setTimeout> | undefined,
  say(m: object) { if (this.ws?.readyState === 1 && this.sid) { this.ws.send(JSON.stringify(m)); return true } return false },
  want() {
    if (!getAuth() || !syncs.size && !orgs.length) { this.stop(); return }
    if (this.ws || this.retry) return
    let ws: WebSocket; try { ws = new WebSocket(wsUrl('live')) } catch { return this.lost() }
    this.ws = ws; this.status = this.fails > 2 ? 'offline' : 'connecting'
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hi', token: getAuth()?.token }))
    ws.onmessage = e => { let m: any; try { m = JSON.parse(e.data) } catch { return } if (m.t === 'hi') { this.sid = m.sid; this.fails = 0; this.status = 'online'; bump(); for (const s of syncs.values()) s.open() } else if (m.space) heard(m); else hears.get(m.t)?.(m) }
    ws.onclose = e => { if (this.ws !== ws) return; this.ws = null; this.sid = ''; for (const s of syncs.values()) s.left(); if (e.code === 4001) void refreshSpaces(); this.lost() }
  },
  lost() {
    this.fails++; this.status = this.fails > 2 ? 'offline' : 'connecting'; bump(); clearTimeout(this.retry)
    // Everyone loses a restarting server at the same moment; coming back at different ones is kinder to it.
    this.retry = setTimeout(() => { this.retry = undefined; this.want() }, Math.min(15_000, 400 * 2 ** this.fails) * (0.5 + Math.random()))
  },
  stop() { clearTimeout(this.retry); this.retry = undefined; const ws = this.ws; this.ws = null; this.sid = ''; this.fails = 0; ws?.close() },
}
if (typeof window !== 'undefined') {
  addEventListener('online', () => { if (line.retry) { clearTimeout(line.retry); line.retry = undefined; line.fails = 0; line.want() } })
  document.addEventListener('visibilitychange', () => { if (!document.hidden && line.retry) { clearTimeout(line.retry); line.retry = undefined; line.want() } })
}

interface Op { op: string; changes: Change[]; events: SentEvent[] }
class SpaceSync {
  /** The last of the server's numbers we have everything up to. 0: nothing yet. */
  private seq = 0
  private dirty = new Map<string, Change>(); private said: SentEvent[] = []; private out = new Map<string, Op>()
  private sendT: ReturnType<typeof setTimeout> | undefined; private saveT: ReturnType<typeof setTimeout> | undefined
  private people = new Map<string, Who>(); private me = { card: null as ID | null, call: false }
  private loaded = false; private seen: Set<string> | null = null
  comments = new Map<ID, Comment>()
  /** Has everything from the server arrived at least once? */
  ready = false
  coming = 0; got = 0
  constructor(public id: ID) {
    void (async () => {
      const [meta, ops] = await Promise.all([kvGet(`sync:${id}`) as Promise<unknown>, kvAll<Op>(`op:${id}:`)]), m = meta as { seq: number; comments: Comment[] } | null
      if (m) { this.seq = m.seq; for (const c of m.comments) this.comments.set(c.id, c) }
      for (const [, o] of ops) this.out.set(o.op, o)
      this.loaded = true; this.ready = this.seq > 0; this.open(); bump()
    })()
  }
  get status(): Status { return line.status }
  open() { if (!this.loaded || !line.sid) return; if (this.seq === 0) this.seen = new Set(); this.got = 0; line.say({ t: 'open', space: this.id, seq: this.seq }) }
  left() { this.people.clear() }

  // -- going out --
  local(d: Delta, events: LogEvent[]) {
    const changes = changesFor(this.id, d), mine = events.filter(e => e.cardId && (cardById(getState(), e.cardId)?.spaceId === this.id || d.cards.some(([was]) => was?.id === e.cardId && was.spaceId === this.id)))
    if (!changes.length && !mine.length) return
    if (!canEdit(this.id) && !(canSay(this.id) && changes.every(c => mayComment(c, getAuth()?.user.id ?? '')))) { syncUi.notice(canSay(this.id) ? 'You can comment here, but not change things' : 'View only'); this.putBack(d); return }
    for (const c of changes) this.dirty.set(c.k + c.id, joined(this.dirty.get(c.k + c.id), c))
    this.said.push(...mine); this.soon()
  }
  /** A viewer's change never leaves; show the truth again. */
  private putBack(d: Delta) { queueMicrotask(() => applyDelta({ cards: d.cards.filter(([a, b]) => a?.spaceId === this.id || b?.spaceId === this.id).map(([a, b]) => [b, a]), columns: d.columns.filter(([a, b]) => (a ?? b)!.spaceId === this.id).map(([a, b]) => [b, a]), sprints: d.sprints.filter(([a, b]) => (a ?? b)!.spaceId === this.id).map(([a, b]) => [b, a]), things: d.things.filter(([a, b]) => (a ?? b)!.spaceId === this.id).map(([a, b]) => [b, a]), spaces: d.spaces.filter(([a, b]) => (a ?? b)!.id === this.id && !!a && !!b).map(([a, b]) => [b, { ...a!, shared: b!.shared, order: b!.order }]) }, 'remote')) }
  raw(c: Change) { this.dirty.set(c.k + c.id, joined(this.dirty.get(c.k + c.id), c)); this.soon(); bump() }
  private soon() { this.sendT ??= setTimeout(() => this.pack(), 90) }
  /** Gather what's changed into a parcel, keep it safe here, and send it. */
  pack() {
    clearTimeout(this.sendT); this.sendT = undefined
    const all = [...this.dirty.values()].filter(c => c.gone || clean(c, this.id)); this.dirty.clear(); const said = this.said; this.said = []
    for (let i = 0; i < Math.max(all.length, said.length); i += 400) {
      const o: Op = { op: `${Date.now().toString(36)}${String(i / 400).padStart(4, '0')}${uid().slice(0, 8)}`, changes: all.slice(i, i + 400), events: said.slice(i, i + 400) }
      this.out.set(o.op, o); void kvSet(`op:${this.id}:${o.op}`, o); if (this.ready) line.say({ t: 'push', space: this.id, ...o })
    }
    bump()
  }
  private settle(op: string) { if (this.out.delete(op)) { void kvDel(`op:${this.id}:${op}`); bump() } }
  /** How many parcels haven't been answered for yet. */
  get waiting() { return this.out.size + (this.dirty.size || this.said.length ? 1 : 0) }
  private mine = (k: Kind, id: ID): Set<string> | null | 'all' => {
    let f: Set<string> | null = null
    const look = (c: Change) => { if (c.k !== k || c.id !== id) return false; if (c.gone) return true; f ??= new Set(); for (const x of Object.keys(c.set ?? {})) f.add(x); return false }
    for (const o of this.out.values()) for (const c of o.changes) if (look(c)) return 'all'
    const c = this.dirty.get(k + id); return c && look(c) ? 'all' : f
  }

  // -- coming in --
  hear(m: any) {
    if (m.t === 'role') { roles.set(this.id, m.role); if (typeof m.coming === 'number') this.coming = m.coming; bump() }
    else if (m.t === 'rows') {
      const rows = m.rows as Row[]; this.got += rows.length
      if (this.seen) for (const r of rows) this.seen.add(r.k + r.id)
      this.take(rows, [], m.events); if (m.seq != null) { this.seq = m.seq; this.save() }
      if (m.ready) this.arrived()
    } else if (m.t === 'ops') { if (m.op) this.settle(m.op); this.take([], m.changes, m.events); this.seq = m.seq; this.save() }
    else if (m.t === 'ack') { this.settle(m.op); if (m.rows) this.take(m.rows, [], []) }
    else if (m.t === 'no') {
      if (m.retry) { setTimeout(() => { const o = this.out.get(m.op); if (o) line.say({ t: 'push', space: this.id, ...o }) }, 3000); return }
      if (m.why === 'not-open') { this.open(); return }
      this.settle(m.op); if (m.why === 'view-only') { syncUi.notice('You can’t change things here'); void refreshSpaces() } if (m.rows) this.take(m.rows, [], [])
    } else if (m.t === 'who') {
      if (m.all) { this.people.clear(); for (const w of m.all) this.people.set(w.sid, w) }
      for (const w of m.set ?? []) if (w.sid !== line.sid) this.people.set(w.sid, w)
      for (const s of m.gone ?? []) this.people.delete(s)
      if (this.viewers().some(u => !membersOf(this.id).some(x => x.id === u.id))) void loadMembers(this.id)
      bump()
    }
  }
  private take(rows: Row[], changes: Change[], events: SentEvent[] = []) {
    let talk = false
    for (const r of rows) if (r.k === 'comments') { talk = true; if (r.data) this.comments.set(r.id, r.data as unknown as Comment); else this.comments.delete(r.id) }
    for (const c of changes) if (c.k === 'comments') { talk = true; if (c.gone) this.comments.delete(c.id); else this.comments.set(c.id, { ...this.comments.get(c.id), ...c.set } as Comment) }
    if (talk) this.byCard = null
    const s = getState(), had = new Set(s.events.slice(-8000).map(e => e.id)), fresh = events.filter(e => !had.has(e.id)) as LogEvent[]
    applyDelta(incoming(s, this.id, rows, changes, this.mine), 'remote', fresh); if (talk) bump()
  }
  /** Everything's here. Send what was waiting, and settle what only this device had. */
  private arrived() {
    const first = !this.ready, fresh = seeds.delete(this.id); this.ready = true
    if (fresh) { for (const c of everything(getState(), this.id)) this.dirty.set(c.k + c.id, c); const own = new Set(cardsOf(getState(), this.id).map(c => c.id)); this.said.push(...getState().events.filter(e => e.cardId && own.has(e.cardId))) }
    else if (first && this.seen) {
      // Coming from a version that synced differently: keep recent work made here that never arrived, and let go of the rest.
      const recent = Date.now() - 3 * 86400_000, s = getState(), gone: Partial<Delta> = {}
      for (const t of TABLES) for (const x of s[t] as (Card | Column | Sprint | Thing)[]) if (x.spaceId === this.id && !this.seen.has(t + x.id)) { if (t !== 'cards' || (x as Card).updatedAt > recent) this.dirty.set(t + x.id, { k: t, id: x.id, set: differs(t, null, x)! }); else (gone[t] ??= [] as never).push([x, null] as never) }
      applyDelta(gone, 'remote')
    }
    this.seen = null
    for (const o of [...this.out.values()].sort((a, b) => (a.op < b.op ? -1 : 1))) line.say({ t: 'push', space: this.id, ...o })
    if (fresh) void shareFiles(this.id)
    if (this.dirty.size || this.said.length) this.pack()
    line.say({ t: 'here', space: this.id, ...this.me }); void loadMembers(this.id); bump()
  }
  private save() { clearTimeout(this.saveT); this.saveT = setTimeout(async () => { const at = { seq: this.seq, comments: [...this.comments.values()] }; await flush(); await kvSet(`sync:${this.id}`, at) }, 500) } // the number only counts once what it covers is saved

  // -- people --
  private others() { const me = getAuth()?.user.id, by = new Map<string, Who>(); for (const w of this.people.values()) if (w.id !== me && !by.has(w.id)) by.set(w.id, w); return [...by.values()] }
  viewers(): Member[] { return this.others().map(u => ({ id: u.id, name: u.name, color: u.color, role: membersOf(this.id).find(m => m.id === u.id)?.role ?? 'viewer' })) }
  /** Who else has this card open right now. */
  on(card: ID): Member[] { const me = getAuth()?.user.id, by = new Map<string, Member>(); for (const w of this.people.values()) if (w.card === card && w.id !== me) by.set(w.id, { id: w.id, name: w.name, color: w.color, role: 'viewer' }); return [...by.values()] }
  /** Who's in this space's call. */
  calling(): Member[] { const by = new Map<string, Member>(); for (const w of this.people.values()) if (w.call) by.set(w.id, { id: w.id, name: w.name, color: w.color, role: 'viewer' }); return [...by.values()] }
  private tellMe() { if (this.ready) line.say({ t: 'here', space: this.id, ...this.me }) }
  look(card: ID | null) { if (this.me.card !== card) { this.me.card = card; this.tellMe() } }
  inCall(call: boolean) { if (this.me.call !== call) { this.me.call = call; this.tellMe() } }

  // -- comments --
  private byCard: Map<ID, Comment[]> | null = null
  talk(card: ID): Comment[] {
    if (!this.byCard) { this.byCard = new Map(); for (const c of this.comments.values()) { const l = this.byCard.get(c.card); if (l) l.push(c); else this.byCard.set(c.card, [c]) } for (const l of this.byCard.values()) l.sort((a, b) => a.at - b.at) }
    return this.byCard.get(card) ?? []
  }
  comment(card: ID, text: string, id = uid()) {
    const t = text.trim().slice(0, 5000), u = getAuth()?.user; if (!t || !u) return
    const c: Comment = { id, card, by: u.id, name: u.name, color: u.color, text: t, at: Date.now() }
    this.comments.set(c.id, c); this.byCard = null; this.raw({ k: 'comments', id: c.id, set: { ...c } })
  }
  editComment(id: ID, text: string) { const c = this.comments.get(id), t = text.trim(); if (!c || !t || t === c.text) return; this.comments.set(id, { ...c, text: t, edited: Date.now() }); this.byCard = null; this.raw({ k: 'comments', id, set: { text: t } }) }
  removeComment(id: ID) { if (!this.comments.delete(id)) return; this.byCard = null; this.raw({ k: 'comments', id, gone: true }) }
  stop() { clearTimeout(this.sendT); if (this.dirty.size || this.said.length) this.pack(); line.say({ t: 'close', space: this.id }); clearTimeout(this.saveT) }
}

function heard(m: any) {
  if (m.t === 'new') { void refreshSpaces(); return }
  if (m.t === 'gone') { roles.delete(m.space); void refreshSpaces(); return }
  syncs.get(m.space)?.hear(m)
}
/** Anything on this device the server hasn't got yet? */
export const unsent = () => [...syncs.values()].reduce((n, s) => n + s.waiting, 0)

async function loadMembers(id: ID) { try { members.set(id, await api<Member[]>(`spaces/${id}/members`)); bump() } catch { /* offline: keep the last list */ } }

function reconcile() {
  const want = new Set(getAuth() ? getState().spaces.filter(x => x.shared && !x.archivedAt && roles.has(x.id)).map(x => x.id) : [])
  for (const [id, s] of syncs) if (!want.has(id)) { s.stop(); syncs.delete(id) }
  for (const id of want) if (!syncs.has(id)) syncs.set(id, new SpaceSync(id))
  line.want(); bump()
}

const newSpace = (s: State, x: { id: ID; name: string }): Space => ({ id: x.id, name: x.name, color: 5, order: (liveSpaces(s).at(-1)?.order ?? -1) + 1, createdAt: Date.now(), archivedAt: null, shared: true })
let checking: Promise<void> | null = null
const asked = new Set<string>()
/** Ask the server which shared spaces this account belongs to, and line the device up with that. */
export function refreshSpaces(): Promise<void> {
  if (!getAuth()) return Promise.resolve()
  return checking ??= (async () => {
    try {
      const me = await refreshMe(), was = new Map(orgOfSpace); orgs = me.orgs
      roles.clear(); orgOfSpace.clear(); for (const x of me.spaces) { roles.set(x.id, x.role); orgOfSpace.set(x.id, x.org ?? null) }
      let s = getState(), moved = false
      for (const x of me.spaces) { const had = s.spaces.find(y => y.id === x.id); if (!had) { s = { ...s, spaces: [...s.spaces, newSpace(s, x)] }; moved = true } else if (!had.shared) { s = { ...s, spaces: s.spaces.map(y => (y === had ? { ...y, shared: true } : y)) }; moved = true } }
      const asks = new Set<string>()
      for (const x of s.spaces) if (x.shared && !roles.has(x.id)) {
        // Shut for now, not taken away: it opens again once you've done what your organisation asks.
        const o = orgs.find(o => o.needs && o.id === was.get(x.id)); if (o) { orgOfSpace.set(x.id, o.id); asks.add(o.name); continue }
        s = { ...s, spaces: s.spaces.map(y => (y.id === x.id ? { ...y, shared: false } : y)) }; moved = true; syncUi.notice(`Removed from “${x.name}”. A copy stays here.`) }
      if (moved) patchDirect(s)
      for (const n of asks) if (!asked.has(n)) { asked.add(n); syncUi.notice(`${n} asks for two-step sign-in. Turn it on in your account to open its spaces.`) }
    } catch { /* offline: keep what we know */ }
    checking = null; reconcile()
  })()
}

export function startSync() {
  // With no connection yet, what was shared still is: remember it from last time.
  void (kvGet('mine') as Promise<unknown>).then(m => { const x = m as { spaces: SpaceRef[]; orgs: OrgRef[] } | null; if (x && getAuth() && !roles.size) { orgs = x.orgs; for (const s of x.spaces) { roles.set(s.id, s.role); orgOfSpace.set(s.id, s.org ?? null) } reconcile() } void refreshSpaces().then(() => { if (getAuth()) void kvSet('mine', { spaces: [...roles].map(([id, role]) => ({ id, role, name: '', org: orgOfSpace.get(id) ?? null })), orgs }) }) })
  onChange((prev, next, source, delta) => {
    if (source === 'remote') return
    const said = addedEvents(prev.events, next.events) ?? []
    for (const s of syncs.values()) s.local(delta, said)
    if (prev.spaces !== next.spaces) reconcile()
  })
  onAuth(() => { if (!getAuth()) { roles.clear(); orgs = []; void kvDel('mine'); reconcile() } else void refreshSpaces() })
  setInterval(() => { if (getAuth() && document.visibilityState === 'visible') void refreshSpaces() }, 120_000)
}

// ---------- actions the UI calls ----------

export async function shareSpace(id: ID, org: string | null = null) {
  const sp = getState().spaces.find(x => x.id === id)
  if (!sp) return
  const r = await api<{ role: Role }>('spaces', 'POST', { id, name: sp.name, org })
  roles.set(id, r.role); orgOfSpace.set(id, org); seeds.add(id)
  patchDirect({ ...getState(), spaces: getState().spaces.map(x => (x.id === id ? { ...x, shared: true } : x)) })
}
/** Put a space you can open on this device. */
export function adopt(r: { id: ID; name: string; role: Role; org?: string | null }) {
  roles.set(r.id, r.role); orgOfSpace.set(r.id, r.org ?? null)
  const s = getState()
  patchDirect({ ...s, spaces: s.spaces.some(x => x.id === r.id) ? s.spaces.map(x => (x.id === r.id ? { ...x, shared: true, archivedAt: null } : x)) : [...s.spaces, newSpace(s, r)] })
  reconcile()
}
export async function joinInvite(token: string) { const r = await api<{ id: ID; name: string; role: Role; org?: string | null }>('invites/accept', 'POST', { token }); adopt(r); return r }
export async function createInvite(id: ID, role: 'editor' | 'commenter' | 'viewer') { const r = await api<{ token: string }>(`spaces/${id}/invites`, 'POST', { role }); return `${location.origin}${location.pathname}#join-${r.token}` }
export async function setMemberRole(id: ID, userId: string, role: Role) { await api(`spaces/${id}/members/${userId}`, 'PATCH', { role }); await loadMembers(id) }
export async function removeMember(id: ID, userId: string) { await api(`spaces/${id}/members/${userId}`, 'DELETE'); await loadMembers(id) }

/** Leave a shared space: it disappears from this device. */
export async function leaveSpace(id: ID) {
  await api(`spaces/${id}/members/${getAuth()!.user.id}`, 'DELETE')
  roles.delete(id); void kvDel(`sync:${id}`)
  const s = getState()
  patchDirect({ ...s, spaces: s.spaces.filter(x => x.id !== id), columns: s.columns.filter(c => c.spaceId !== id), cards: s.cards.filter(c => c.spaceId !== id), sprints: s.sprints.filter(x => x.spaceId !== id), things: s.things.filter(x => x.spaceId !== id) })
}
export { loadMembers }
