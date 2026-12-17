import type { Card, ID, Sprint, State } from './types'
import { addDays, daysBetween, keyOf, todayKey } from './dates'
import { colsOf } from './store'

/** Points if any card in the set is pointed, otherwise card counts. */
export function unitOf(cards: Card[]): 'points' | 'cards' {
  return cards.some(c => (c.points ?? 0) > 0) ? 'points' : 'cards'
}
const weight = (c: Card, u: 'points' | 'cards') => (u === 'points' ? c.points ?? 0 : 1)

export function sprintCards(s: State, sprintId: ID) {
  return s.cards.filter(c => c.sprintId === sprintId && !c.archivedAt)
}

export function sprintStats(s: State, sp: Sprint, today = todayKey()) {
  const cards = sprintCards(s, sp.id)
  const unit = unitOf(cards)
  const total = cards.reduce((n, c) => n + weight(c, unit), 0)
  const done = cards.filter(c => c.doneAt).reduce((n, c) => n + weight(c, unit), 0)
  const daysLeft = Math.max(0, daysBetween(today, sp.end))
  return { cards, unit, total, done, daysLeft, length: daysBetween(sp.start, sp.end) + 1 }
}

export interface BurnPoint { day: string; ideal: number; remaining: number | null }

/** Remaining work at the end of each sprint day, against a straight ideal line. */
export function burndown(s: State, sp: Sprint, today = todayKey()): BurnPoint[] {
  const { cards, unit, total } = sprintStats(s, sp, today)
  const n = daysBetween(sp.start, sp.end)
  const out: BurnPoint[] = []
  for (let i = 0; i <= n; i++) {
    const day = addDays(sp.start, i)
    const doneBy = cards.filter(c => c.doneAt && keyOf(new Date(c.doneAt)) <= day).reduce((t, c) => t + weight(c, unit), 0)
    out.push({ day, ideal: n ? total * (1 - i / n) : 0, remaining: day <= today ? total - doneBy : null })
  }
  return out
}

/** Cards per column at the end of each day, rebuilt from the event log. */
export function flow(s: State, spaceId: ID, days = 14, today = todayKey()) {
  const cols = colsOf(s, spaceId)
  const byName = new Map(cols.map(c => [c.name, c.id]))
  const cards = s.cards.filter(c => c.spaceId === spaceId)
  const moves = s.events.filter(e => (e.kind === 'move' || e.kind === 'create') && e.cardId).sort((a, b) => a.at - b.at)
  const range = Array.from({ length: days }, (_, i) => addDays(today, i - days + 1))
  return range.map(day => {
    const end = new Date(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10) + 1).getTime()
    const counts: Record<ID, number> = Object.fromEntries(cols.map(c => [c.id, 0]))
    for (const c of cards) {
      if (c.createdAt >= end || (c.archivedAt && c.archivedAt < end)) continue
      let col: ID | undefined
      for (const e of moves) { if (e.cardId !== c.id || e.at >= end) continue; col = byName.get(e.text) ?? col }
      col ??= c.columnId && c.updatedAt < end ? c.columnId : cols.find(x => !x.done)?.id
      if (col && col in counts) counts[col]++
    }
    return { day, counts }
  })
}

/** Days from first leaving the first column (or creation) to done, for recently finished cards. */
export function cycleTimes(s: State, spaceId: ID, within = 30, today = todayKey()) {
  const first = colsOf(s, spaceId)[0]
  return s.cards
    .filter(c => c.spaceId === spaceId && c.doneAt && daysBetween(keyOf(new Date(c.doneAt)), today) < within)
    .map(c => {
      const start = s.events.find(e => e.cardId === c.id && e.kind === 'move' && e.text !== first?.name)?.at ?? c.createdAt
      return { card: c, days: Math.max(0, (c.doneAt! - start) / 86400000) }
    })
    .sort((a, b) => b.card.doneAt! - a.card.doneAt!)
}

export function percentile(xs: number[], p: number) {
  if (!xs.length) return 0
  const a = [...xs].sort((x, y) => x - y)
  return a[Math.min(a.length - 1, Math.floor(p * a.length))]
}
