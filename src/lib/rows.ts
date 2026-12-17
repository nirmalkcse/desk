/*
 * What a shared space is made of, and what each part may contain. Used on both sides: the app to send
 * only real changes, the server to refuse anything else. Field by field, so two people editing
 * different parts of one card both keep their change.
 */
export type Kind = 'space' | 'columns' | 'cards' | 'sprints' | 'comments'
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

export const SPEC: Record<Kind, Record<string, Check>> = {
  space: { name: text(60), color: num, kind: maybe(text(20)), mode: maybe(text(10)), roomId: maybe(id) },
  columns: { id, spaceId: id, name: text(60), order: num, done: bool, wip: maybe(num) },
  cards: {
    id, spaceId: id, columnId: maybe(id), title: text(500), notes: text(100_000), due: maybe(day), time: maybe(text(5)), labels: list(8, num), checklist: list(300, shape({ id, text: text(500), done: bool })), order: num,
    createdAt: num, updatedAt: num, doneAt: maybe(num), archivedAt: maybe(num), lucky: maybe(bool), points: maybe(num), priority: maybe(num), sprintId: maybe(id), assignee: maybe(id), next: maybe(text(200)),
    handoff: maybe(shape({ from: id, to: id, at: num, note: text(300), said: text(300), back: text(300) })),
  },
  sprints: { id, spaceId: id, name: text(60), goal: text(500), start: day, end: day, status: text(10), closedAt: maybe(num), retro: maybe(text(5000)), committed: maybe(num), completed: maybe(num) },
  comments: { id, card: id, by: id, name: text(60), color: num, text: text(5000), at: num, edited: maybe(num) },
}
export const EVENTS = new Set(['create', 'move', 'done', 'reopen', 'archive', 'restore', 'rename', 'focus', 'assign', 'handoff', 'due', 'points'])

/** Pure: keep only what's allowed. Null if nothing is left worth doing. */
export function clean(c: unknown, spaceId: string): Change | null {
  const x = c as Change | null
  if (!x || typeof x !== 'object' || typeof x.k !== 'string' || !Object.hasOwn(SPEC, x.k) || typeof x.id !== 'string' || !x.id || x.id.length > 80) return null
  if (x.k === 'space' && x.id !== spaceId) return null
  if (x.gone) return x.k === 'space' ? null : { k: x.k, id: x.id, gone: true }
  const set: Record<string, unknown> = {}
  for (const [f, v] of Object.entries(x.set ?? {})) if (Object.hasOwn(SPEC[x.k], f) && SPEC[x.k][f](v)) set[f] = v
  if ('spaceId' in set && set.spaceId !== spaceId) return null
  if ('id' in set && set.id !== x.id) return null
  return Object.keys(set).length ? { k: x.k, id: x.id, set } : null
}
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)
/** Pure: the fields that differ. Something taken away travels as null. */
export function differs(k: Kind, was: object | null, now: object): Record<string, unknown> | null {
  const a = (was ?? {}) as Record<string, unknown>, b = now as Record<string, unknown>, set: Record<string, unknown> = {}
  for (const f of Object.keys(SPEC[k])) { const x = a[f] ?? null, y = b[f] ?? null; if (was ? same(x, y) : y === null) continue; if (y === null && !SPEC[k][f](null)) continue; set[f] = y }
  return Object.keys(set).length ? set : null
}
