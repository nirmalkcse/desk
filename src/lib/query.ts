/* Finding the cards you mean: filters, sorting and grouping, the same everywhere. Pure. */
import { addDays, todayKey } from './dates'
import type { Card, Field, FieldValue, ID } from './types'

export interface Filter { q?: string; /** Account ids, plus 'me' and 'none'. */ who?: string[]; labels?: number[]; due?: 'late' | 'today' | 'week' | 'none'; priority?: number[]; goal?: string[]; state?: 'open' | 'done' | 'blocked'; f?: Record<ID, FieldValue[]> }
export interface Look { filter: Filter; sort?: { by: string; dir: 1 | -1 }; group?: string }
export interface Ctx { me?: ID | null; today?: string; blocked: (c: Card) => boolean }

export const isEmpty = (f: Filter) => !Object.entries(f).some(([, v]) => (Array.isArray(v) ? v.length : typeof v === 'object' && v ? Object.values(v).some(x => (x as unknown[]).length) : v))
export function matches(c: Card, f: Filter, ctx: Ctx): boolean {
  const today = ctx.today ?? todayKey()
  if (f.q) { const q = f.q.toLowerCase(); if (!c.title.toLowerCase().includes(q) && !c.notes.toLowerCase().includes(q)) return false }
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
