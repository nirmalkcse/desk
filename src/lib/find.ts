/*
 * Finding things without looking at everything. One index follows the live state, and each change
 * updates only the entries it touched, so a tick costs the same with fifty cards or fifty thousand.
 * Asking about some other state (a past one, a test's) builds an index for it on the spot.
 */
import { keyOf } from './dates'
import type { Card, ID, State } from './types'

/** What became what. `null` on one side means it was added or removed. */
export type Pair<T> = [before: T | null, after: T | null]

/** Pure: what changed between two lists that are mostly the same objects. Quick when little did. */
export function changed<T extends { id: ID }>(a: T[], b: T[]): Pair<T>[] {
  if (a === b) return []
  const out: Pair<T>[] = []
  let i = 0, x = a.length, y = b.length
  while (i < x && i < y && a[i].id === b[i].id) { if (a[i] !== b[i]) out.push([a[i], b[i]]); i++ }
  while (x > i && y > i && a[x - 1].id === b[y - 1].id) { x--; y--; if (a[x] !== b[y]) out.push([a[x], b[y]]) }
  if (i === x) { for (; i < y; i++) out.push([null, b[i]]); return out }
  if (i === y) { for (; i < x; i++) out.push([a[i], null]); return out }
  const left = new Map<ID, T>(); for (let k = i; k < x; k++) left.set(a[k].id, a[k])
  for (let k = i; k < y; k++) { const was = left.get(b[k].id) ?? null; left.delete(b[k].id); if (was !== b[k]) out.push([was, b[k]]) }
  for (const was of left.values()) out.push([was, null])
  return out
}

/** Which pile a card lies in: a column, a space with no column, the inbox, or the drawer. */
const pile = (c: Card) => (c.archivedAt ? 'x' : c.columnId ? `c${c.columnId}` : `s${c.spaceId ?? ''}`)
const byOrder = (a: Card, b: Card) => a.order - b.order || (a.id < b.id ? -1 : 1)
const bag = <K,>(m: Map<K, Map<ID, Card>>, k: K) => { let b = m.get(k); if (!b) m.set(k, b = new Map()); return b }
const NONE: Card[] = []

class Index {
  id = new Map<ID, Card>()
  private piles = new Map<string, Card[]>()
  /** Cards not in the drawer, by space, by due day, and by the day they were finished. */
  space = new Map<ID | null, Map<ID, Card>>(); due = new Map<string, Map<ID, Card>>(); done = new Map<string, Map<ID, Card>>(); sprint = new Map<ID, Map<ID, Card>>()
  finished = new Map<ID | null, number>()
  private lists = new Map<ID | null, Card[]>()
  constructor(public cards: Card[]) {
    for (const c of cards) { this.id.set(c.id, c); const p = pile(c), l = this.piles.get(p); if (l) l.push(c); else this.piles.set(p, [c]); this.file(c) }
    for (const l of this.piles.values()) l.sort(byOrder)
  }
  private file(c: Card) {
    if (c.archivedAt) return
    bag(this.space, c.spaceId).set(c.id, c); this.lists.delete(c.spaceId)
    if (c.due) bag(this.due, c.due).set(c.id, c)
    if (c.sprintId) bag(this.sprint, c.sprintId).set(c.id, c)
    if (c.doneAt) { bag(this.done, keyOf(new Date(c.doneAt))).set(c.id, c); this.finished.set(c.spaceId, (this.finished.get(c.spaceId) ?? 0) + 1) }
  }
  private unfile(c: Card) {
    if (c.archivedAt) return
    this.space.get(c.spaceId)?.delete(c.id); this.lists.delete(c.spaceId)
    if (c.due) this.due.get(c.due)?.delete(c.id)
    if (c.sprintId) this.sprint.get(c.sprintId)?.delete(c.id)
    if (c.doneAt) { this.done.get(keyOf(new Date(c.doneAt)))?.delete(c.id); this.finished.set(c.spaceId, (this.finished.get(c.spaceId) ?? 1) - 1) }
  }
  advance(cards: Card[], pairs: Pair<Card>[]) {
    // Piles are replaced, never edited: anyone still holding the old list keeps seeing the old list.
    const fresh = new Map<string, Map<ID, Card>>(), gone = new Map<string, Set<ID>>()
    for (const [was, now] of pairs) {
      if (was) { this.unfile(was); if (!now) this.id.delete(was.id); const p = pile(was); let g = gone.get(p); if (!g) gone.set(p, g = new Set()); g.add(was.id) }
      if (now) { this.id.set(now.id, now); this.file(now); bag(fresh, pile(now)).set(now.id, now) }
    }
    for (const p of new Set([...gone.keys(), ...fresh.keys()])) {
      const g = gone.get(p), f = fresh.get(p), l = (this.piles.get(p) ?? NONE).filter(c => !g?.has(c.id))
      if (f && f.size < 8) for (const c of f.values()) { let a = 0, b = l.length; while (a < b) { const m = (a + b) >> 1; if (byOrder(l[m], c) < 0) a = m + 1; else b = m } l.splice(a, 0, c) }
      else if (f) { l.push(...f.values()); l.sort(byOrder) }
      this.piles.set(p, l)
    }
    this.cards = cards
  }
  in(p: string) { return this.piles.get(p) ?? NONE }
  all(space: ID | null) { let l = this.lists.get(space); if (!l) this.lists.set(space, l = [...(this.space.get(space)?.values() ?? [])]); return l }
}

let live = new Index([])
const others = new WeakMap<Card[], Index>()
/** The store calls this on every change. */
export function follow(next: State, pairs: Pair<Card>[] | null) { if (pairs) { if (next.cards !== live.cards) live.advance(next.cards, pairs) } else live = new Index(next.cards) }
const of = (s: State) => { if (s.cards === live.cards) return live; let i = others.get(s.cards); if (!i) others.set(s.cards, i = new Index(s.cards)); return i }

// These hand out shared lists. Read them, copy them, but don't change them in place.
export const cardById = (s: State, id: ID | null | undefined) => (id ? of(s).id.get(id) : undefined)
/** A column's cards in order; with no column, the inbox or a space's loose cards. */
export const cardsIn = (s: State, columnId: ID | null, spaceId: ID | null = null): Card[] => of(s).in(columnId ? `c${columnId}` : `s${spaceId ?? ''}`)
/** Everything in a space that isn't in the drawer, in no particular order. */
export const cardsOf = (s: State, spaceId: ID | null): Card[] => of(s).all(spaceId)
export const inSprint = (s: State, sprintId: ID): Card[] => [...(of(s).sprint.get(sprintId)?.values() ?? [])]
export const inDrawer = (s: State): Card[] => of(s).in('x')
/** How many cards a space has, and how many of them are finished. */
export const countOf = (s: State, spaceId: ID | null) => { const i = of(s); return { all: i.space.get(spaceId)?.size ?? 0, done: i.finished.get(spaceId) ?? 0 } }
const between = (m: Map<string, Map<ID, Card>>, from: string, to: string) => { const out: Card[] = []; for (const [k, b] of m) if (b.size && k >= from && k <= to) out.push(...b.values()); return out }
/** Cards due from one day to another, both included. Days are YYYY-MM-DD, so they compare as text. */
export const dueBetween = (s: State, from: string, to: string) => between(of(s).due, from, to)
export const finishedBetween = (s: State, from: string, to: string) => between(of(s).done, from, to)
