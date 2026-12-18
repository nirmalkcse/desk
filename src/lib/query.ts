/* Finding the cards you mean: filters, sorting and grouping, the same everywhere. Pure. */
import { addDays, todayKey } from './dates'
import type { Card, Field, FieldValue, ID } from './types'

export interface Filter { q?: string; /** Account ids, plus 'me' and 'none'. */ who?: string[]; labels?: number[]; due?: 'late' | 'today' | 'week' | 'none'; priority?: number[]; goal?: string[]; state?: 'open' | 'done' | 'blocked'; f?: Record<ID, FieldValue[]> }
export interface Look { filter: Filter; sort?: { by: string; dir: 1 | -1 }; group?: string }
export interface Ctx { me?: ID | null; today?: string; blocked: (c: Card) => boolean; /** A person's name, for @name in the find field. */ nameOf?: (id: ID) => string | undefined }

/**
 * Words in the find field that filter instead of search: "urgent" "high" "medium" "low", "late" "overdue" "today"
 * "this week", "done" "open" "waiting", and "@name" or "@me". Anything in quotes is searched as it's written.
 */
export interface Typed { text: string; priority?: number; due?: 'late' | 'today' | 'week'; state?: 'open' | 'done' | 'blocked'; who: string[] }
const seen = new Map<string, Typed>()
export function typed(q: string): Typed {
  const had = seen.get(q); if (had) return had
  const out: Typed = { text: '', who: [] }, words: string[] = []
  const src = q.toLowerCase().replace(/"([^"]*)"/g, (_, x: string) => { words.push(x); return ' ' }).replace(/\bthis week\b/g, ' \u0001week ')
  for (const w of src.split(/\s+/).filter(Boolean)) {
    const pr = ({ urgent: 4, high: 3, medium: 2, low: 1 } as Record<string, number>)[w]
    if (pr) out.priority = pr
    else if (w === 'late' || w === 'overdue') out.due = 'late'
    else if (w === 'today') out.due = 'today'
    else if (w === '\u0001week') out.due = 'week'
    else if (w === 'done' || w === 'finished') out.state = 'done'
    else if (w === 'open') out.state = 'open'
    else if (w === 'waiting' || w === 'blocked') out.state = 'blocked'
    else if (w.startsWith('@') && w.length > 1) out.who.push(w.slice(1))
    else words.push(w)
  }
  out.text = words.join(' ').trim()
  if (seen.size > 200) seen.clear(); seen.set(q, out); return out
}

export const isEmpty = (f: Filter) => !Object.entries(f).some(([, v]) => (Array.isArray(v) ? v.length : typeof v === 'object' && v ? Object.values(v).some(x => (x as unknown[]).length) : v))
export function matches(c: Card, f: Filter, ctx: Ctx): boolean {
  const today = ctx.today ?? todayKey()
  if (f.q) {
    const t = typed(f.q)
    if (t.text) { const q = t.text; if (!c.title.toLowerCase().includes(q) && !c.notes.toLowerCase().includes(q)) return false }
    if (t.priority && (c.priority ?? 0) !== t.priority) return false
    if (t.state === 'open' ? c.doneAt : t.state === 'done' ? !c.doneAt : t.state === 'blocked' && !ctx.blocked(c)) return false
    if (t.due && !(c.due && (t.due === 'late' ? c.due < today && !c.doneAt : t.due === 'today' ? c.due === today : c.due >= today && c.due <= addDays(today, 7)))) return false
    for (const w of t.who) { if (w === 'me' ? !ctx.me || c.assignee !== ctx.me : !c.assignee || !(ctx.nameOf?.(c.assignee) ?? '').toLowerCase().includes(w)) return false }
  }
  if (f.who?.length && !f.who.some(w => (w === 'none' ? !c.assignee : w === 'me' ? !!ctx.me && c.assignee === ctx.me : c.assignee === w))) return false
  if (f.labels?.length && !f.labels.some(l => c.labels.includes(l))) return false
  if (f.priority?.length && !f.priority.includes(c.priority ?? 0)) return false
  if (f.goal?.length && !f.goal.some(g => (g === 'none' ? !c.goalId : c.goalId === g))) return false
  if (f.due === 'none' ? c.due : f.due && !(c.due && (f.due === 'late' ? c.due < today && !c.doneAt : f.due === 'today' ? c.due === today : c.due >= today && c.due <= addDays(today, 7)))) return false
  if (f.state === 'open' ? c.doneAt : f.state === 'done' ? !c.doneAt : f.state === 'blocked' && !ctx.blocked(c)) return false
  for (const [id, want] of Object.entries(f.f ?? {})) if (want.length && !want.includes(c[`f:${id}`] ?? null)) return false
  return true
}
/** The value to sort by. Nothing sorts last, whichever way round. */
export function worth(c: Card, by: string): string | number | null {
  if (by.startsWith('f:')) { const v = c[by as `f:${string}`]; return v === undefined || v === null || v === '' ? null : typeof v === 'boolean' ? Number(v) : typeof v === 'string' ? v.toLowerCase() : v }
  switch (by) { case 'title': return c.title.toLowerCase(); case 'due': return c.due ? c.due + (c.time ?? '99') : null; case 'start': return c.start ?? null; case 'priority': return c.priority ? -c.priority : null; case 'points': return c.points ?? null; case 'updated': return -c.updatedAt; case 'created': return -c.createdAt; default: return null }
}
export function sorted(cards: Card[], s: Look['sort']): Card[] {
  if (!s) return cards
  const v = new Map(cards.map(c => [c, worth(c, s.by)]))
  return [...cards].sort((a, b) => { const x = v.get(a)!, y = v.get(b)!; return x === y ? 0 : x === null ? 1 : y === null ? -1 : (x < y ? -1 : 1) * s.dir })
}
export interface Group { id: string; name: string; color?: number; cards: Card[] }
/** Sort cards into piles. Empty piles are left out, except where `all` names them. */
export function grouped(cards: Card[], by: string, names: { who: (id: ID) => string | undefined; goal: (id: ID) => string | undefined; fields: Field[] }): Group[] {
  const m = new Map<string, Group>(), put = (id: string, name: string, c: Card, color?: number) => { let g = m.get(id); if (!g) m.set(id, g = { id, name, color, cards: [] }); g.cards.push(c) }
  const field = by.startsWith('f:') ? names.fields.find(f => `f:${f.id}` === by) : undefined
  for (const c of cards) {
    if (by === 'who') put(c.assignee ?? 'none', c.assignee ? names.who(c.assignee) ?? 'Someone' : 'Nobody yet', c)
    else if (by === 'goal') put(c.goalId ?? 'none', (c.goalId && names.goal(c.goalId)) || 'No goal', c)
    else if (by === 'priority') put(String(9 - (c.priority ?? 0)), ['No priority', 'Low', 'Medium', 'High', 'Urgent'][c.priority ?? 0], c)
    else if (field) { const v = c[by as `f:${string}`], o = field.options?.find(o => o.id === v); put(v == null || v === '' ? 'none' : String(v), v == null || v === '' ? `No ${field.name.toLowerCase()}` : o?.name ?? (field.type === 'person' ? names.who(String(v)) ?? 'Someone' : field.type === 'check' ? field.name : String(v)), c, o?.color) }
  }
  const at = new Map(field?.options?.map((o, i) => [o.id, i]))
  return [...m.values()].sort((a, b) => (a.id === 'none' ? 1 : b.id === 'none' ? -1 : by === 'priority' ? Number(a.id) - Number(b.id) : at.size ? (at.get(a.id) ?? 99) - (at.get(b.id) ?? 99) : a.name.localeCompare(b.name)))
}
