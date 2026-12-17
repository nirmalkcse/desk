/* "When this, do that", as sentences with a few blanks to fill, instead of a blank canvas. What each one does is decided here and run by the server. Pure. */
import type { Card, Thing } from './types'
export type Blank = 'column' | 'to' | 'person' | 'days'
/** A sentence: plain words, and blanks by name. */
export interface Recipe { id: string; says: (string | { blank: Blank; from?: Partial<Record<'days', number>> })[] }
const col = { blank: 'column' as const }, to = { blank: 'to' as const }, who = { blank: 'person' as const }, days = { blank: 'days' as const }
export const RECIPES: Recipe[] = [
  { id: 'move-give', says: ['When a card moves to', col, 'give it to', who] },
  { id: 'move-yes', says: ['When a card moves to', col, 'ask', who, 'for a yes'] },
  { id: 'move-due', says: ['When a card moves to', col, 'make it due in', days, 'days'] },
  { id: 'ask-give', says: ['When a request arrives, give it to', who] },
  { id: 'free-move', says: ['When everything a card waits for is done, move it to', to] },
  { id: 'steps-move', says: ['When every step in a card’s checklist is ticked, move it to', to] },
  { id: 'late-urgent', says: ['When a card is', days, 'days late, mark it urgent'] },
  { id: 'done-drawer', says: ['When a card has been done for', days, 'days, put it in the drawer'] },
]
export const recipeOf = (t: Thing) => RECIPES.find(r => r.id === t.data.recipe)
export const ready = (t: Thing) => { const r = recipeOf(t); return !!r && !!t.data.on && r.says.every(x => typeof x === 'string' || (x.blank === 'days' ? t.data.days >= 0 : !!t.data[x.blank])) }
type Set = Partial<Card>
const later = (day: string, n: number) => { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const apart = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400_000)

export interface Moment { was: Card | null; now: Card; today: string; by: string; /** It came in through a form. */ asked: boolean }
/** What a rule does to the card that just changed, if anything. */
export function onChange(t: Thing, m: Moment): Set | null {
  if (!ready(t) || m.now.archivedAt) return null
  const d = t.data, c = m.now, arrived = c.columnId === d.column && m.was?.columnId !== d.column
  switch (d.recipe) {
    case 'move-give': return arrived && c.assignee !== d.person ? { assignee: d.person } : null
    case 'move-yes': return arrived && !c.approval?.ask.includes(d.person) ? { approval: { by: m.by || t.by || '', ask: [...(c.approval?.ask ?? []), d.person], ok: c.approval?.ok ?? [], no: null } } : null
    case 'move-due': return arrived && !c.due ? { due: later(m.today, d.days) } : null
    case 'ask-give': return m.asked && !m.was && !c.assignee ? { assignee: d.person } : null
    case 'steps-move': return c.checklist?.length && c.checklist.every(x => x.done) && m.was && !m.was.checklist?.every(x => x.done) && c.columnId !== d.to ? { columnId: d.to } : null
    default: return null
  }
}
/** What it does to the cards that were waiting, now that `done` is finished. */
export function onFree(t: Thing, done: string, all: Card[]): [string, Set][] {
  if (!ready(t) || t.data.recipe !== 'free-move') return []
  const fin = new Set(all.filter(c => c.doneAt || c.archivedAt).map(c => c.id)), there = new Set(all.map(c => c.id)); fin.add(done)
  return all.filter(c => c.blockedBy?.includes(done) && !c.doneAt && !c.archivedAt && c.columnId !== t.data.to && c.blockedBy.every(b => fin.has(b) || !there.has(b))).map(c => [c.id, { columnId: t.data.to }])
}
/** What it does just because time has passed. */
export function onTime(t: Thing, all: Card[], today: string, now: number): [string, Set][] {
  if (!ready(t)) return []
  if (t.data.recipe === 'late-urgent') return all.filter(c => c.due && !c.doneAt && !c.archivedAt && (c.priority ?? 0) < 4 && apart(c.due, today) >= Math.max(1, t.data.days)).map(c => [c.id, { priority: 4 }])
  if (t.data.recipe === 'done-drawer') return all.filter(c => c.doneAt && !c.archivedAt && now - c.doneAt >= t.data.days * 86400_000).map(c => [c.id, { archivedAt: now }])
  return []
}
