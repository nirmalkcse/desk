/*
 * What a shared space is made of, and what each part may contain. Used on both sides: the app to send
 * only real changes, the server to refuse anything else. Field by field, so two people editing
 * different parts of one card both keep their change.
 */
export type Kind = 'space' | 'columns' | 'cards' | 'sprints' | 'comments' | 'things'
/** One change to one thing. `set` has only the fields that changed. */
export interface Change { k: Kind; id: string; set?: Record<string, unknown>; gone?: boolean }
export interface SentEvent { id: string; at: number; kind: string; cardId: string | null; text: string; by?: string }
/** What the server sends when catching up: whole rows. */
export interface Row { k: Kind; id: string; data: Record<string, unknown> | null }

type Check = (v: unknown) => boolean
const text = (max: number): Check => v => typeof v === 'string' && v.length <= max
const num: Check = v => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e15
const maybe = (c: Check): Check => v => v === null || c(v)
const bool: Check = v => typeof v === 'boolean'
const id = text(80), day: Check = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v)
const list = (max: number, c: Check): Check => v => Array.isArray(v) && v.length <= max && v.every(c)
const shape = (s: Record<string, Check>): Check => v => !!v && typeof v === 'object' && !Array.isArray(v) && Object.entries(v).every(([k, x]) => Object.hasOwn(s, k) && s[k](x))

const value: Check = v => v === null || typeof v === 'boolean' || num(v) || text(2000)(v)
/** Anything that's plain data and not enormous. */
const plain = (max: number): Check => v => !!v && typeof v === 'object' && !Array.isArray(v) && JSON.stringify(v).length <= max
const isField = (f: string) => /^f:[\w-]{1,40}$/.test(f)
/** One part of a thing's data, as a field of its own ("d:why", "d:cards/abc"), so two people in one goal, meeting or sheet both keep what they did. */
const isPart = (f: string) => /^d:[\w-]{1,40}(\/[\w:.-]{1,170})?$/.test(f) && !/(__proto__|constructor|prototype)/.test(f)
const part: Check = v => v === null || JSON.stringify(v).length <= 100_000
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
/** Pure: a row with a change applied. */
export function put(was: Record<string, unknown> | null, set: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = { ...was }; for (const [f, v] of Object.entries(set)) if (!f.startsWith('d:')) next[f] = v
  for (const [f, v] of Object.entries(set)) {
    if (!f.startsWith('d:')) continue
    const at = f.indexOf('/'), top = at < 0 ? f.slice(2) : f.slice(2, at), data = { ...(isObj(next.data) ? next.data : {}) }
    if (at < 0) { if (v === null) delete data[top]; else data[top] = v } else { const in_ = { ...(isObj(data[top]) ? data[top] : {}) }; if (v === null) delete in_[f.slice(at + 1)]; else in_[f.slice(at + 1)] = v; data[top] = in_ }
    next.data = data
  }
  return next
}
/** Pure: what changed inside a thing's data, part by part. */
function parts(a: Record<string, unknown>, b: Record<string, unknown>): Record<string, unknown> | null {
  const out: Record<string, unknown> = {}
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[k] ?? null, y = b[k] ?? null; if (same(x, y)) continue
    if (isObj(x) && isObj(y)) for (const j of new Set([...Object.keys(x), ...Object.keys(y)])) { if (same(x[j] ?? null, y[j] ?? null)) continue; if (!isPart(`d:${k}/${j}`)) return null; out[`d:${k}/${j}`] = y[j] ?? null }
    else { if (!isPart(`d:${k}`)) return null; out[`d:${k}`] = y }
  }
  return out
}
export const SPEC: Record<Kind, Record<string, Check>> = {
  space: { key: v => typeof v === 'string' && /^[A-Z][A-Z0-9]{0,7}$/.test(v), name: text(60), color: num, kind: maybe(text(20)), mode: maybe(text(10)), roomId: maybe(id), fields: list(40, shape({ id: text(40), name: text(60), type: text(10), options: list(60, shape({ id, name: text(60), color: num })), unit: text(12) })) },
  columns: { id, spaceId: id, name: text(60), order: num, done: bool, wip: maybe(num) },
  cards: {
    id, spaceId: id, columnId: maybe(id), title: text(500), notes: text(100_000), due: maybe(day), time: maybe(text(5)), labels: list(8, num), checklist: list(300, shape({ id, text: text(500), done: bool })), order: num,
    createdAt: num, updatedAt: num, doneAt: maybe(num), archivedAt: maybe(num), lucky: maybe(bool), points: maybe(num), priority: maybe(num), sprintId: maybe(id), assignee: maybe(id), next: maybe(text(200)),
    start: maybe(day), blockedBy: list(60, id), goalId: maybe(id), repeat: maybe(text(60)), askedBy: maybe(id), n: num, links: list(60, shape({ id: text(200), kind: text(10), title: text(300), url: v => typeof v === 'string' && v.length <= 1000 && /^https?:\/\//.test(v), state: text(12), by: text(80), at: num })), approval: maybe(shape({ by: text(80), ask: list(30, id), ok: list(30, id), no: maybe(shape({ by: id, why: text(300) })) })), files: list(60, shape({ id, name: text(200), size: num, type: text(120) })),
    handoff: maybe(shape({ from: id, to: id, at: num, note: text(300), said: text(300), back: text(300) })),
  },
  sprints: { id, spaceId: id, name: text(60), goal: text(500), start: day, end: day, status: text(10), closedAt: maybe(num), retro: maybe(text(5000)), committed: maybe(num), completed: maybe(num) },
  comments: { id, card: id, by: id, name: text(60), color: num, text: text(5000), at: num, edited: maybe(num) },
  things: { id, spaceId: id, type: v => typeof v === 'string' && ['goal', 'view', 'doc', 'decision', 'form', 'template', 'sheet', 'meet', 'rule', 'plugin'].includes(v), name: text(200), order: num, createdAt: num, updatedAt: num, by: maybe(id), archivedAt: maybe(num), data: plain(200_000) },
}
export const EVENTS = new Set(['create', 'move', 'done', 'reopen', 'archive', 'restore', 'rename', 'focus', 'assign', 'handoff', 'due', 'points'])

/** Pure: keep only what's allowed. Null if nothing is left worth doing. */
export function clean(c: unknown, spaceId: string): Change | null {
  const x = c as Change | null
  if (!x || typeof x !== 'object' || typeof x.k !== 'string' || !Object.hasOwn(SPEC, x.k) || typeof x.id !== 'string' || !x.id || x.id.length > 80) return null
  if (x.k === 'space' && x.id !== spaceId) return null
  if (x.gone) return x.k === 'space' ? null : { k: x.k, id: x.id, gone: true }
  const set: Record<string, unknown> = {}
  for (const [f, v] of Object.entries(x.set ?? {})) if (Object.hasOwn(SPEC[x.k], f) ? SPEC[x.k][f](v) : (x.k === 'cards' && isField(f) && value(v)) || (x.k === 'things' && isPart(f) && part(v))) set[f] = v
  if ('spaceId' in set && set.spaceId !== spaceId) return null
  if ('id' in set && set.id !== x.id) return null
  return Object.keys(set).length ? { k: x.k, id: x.id, set } : null
}
/** Pure: may someone who can comment, but not change things, send this? Comments, their own answers, and their own yes. */
export function mayComment(c: Change, me: string): boolean {
  if (c.k === 'comments') return true
  const f = Object.keys(c.set ?? {}).filter(x => x !== 'updatedAt'); if (c.gone) return false
  return c.k === 'cards' ? f.every(x => x === 'approval') : c.k === 'things' && f.every(x => x.startsWith('d:said/') && x.endsWith(`:${me}`))
}
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)
/** Pure: the fields that differ. Something taken away travels as null. */
export function differs(k: Kind, was: object | null, now: object): Record<string, unknown> | null {
  const a = (was ?? {}) as Record<string, unknown>, b = now as Record<string, unknown>, set: Record<string, unknown> = {}
  const extra = k === 'cards' ? [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(isField) : []
  for (const f of [...Object.keys(SPEC[k]), ...extra]) { const x = a[f] ?? null, y = b[f] ?? null; if (was ? same(x, y) : y === null) continue; if (y === null && !isField(f) && !SPEC[k][f](null)) continue; set[f] = y }
  if (k === 'things' && was && 'data' in set && isObj(a.data) && isObj(b.data)) { const p = parts(a.data, b.data); if (p) { delete set.data; Object.assign(set, p) } }
  return Object.keys(set).length ? set : null
}
