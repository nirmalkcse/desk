import { useSyncExternalStore } from 'react'
import type { Card, Column, Field, FieldValue, ID, LogEvent, Prefs, Space, Sprint, State, EventKind, Thing, ThingType } from './types'
import { addDays, daysBetween, todayKey } from './dates'
import { nextDay } from './repeat'
import type { Choices, Preset } from './presets'
import { hasSample, withSample, withoutSample } from './sample'
import { load, nothing, save } from './db'
import { cardById, cardsIn, changed, follow, inSprint, type Pair } from './find'

/*
 * One immutable state tree. Every action builds a new tree and records the
 * previous one for undo. Actions are named and small on purpose: each maps to
 * one server mutator when sync arrives (Phase 2), so the UI won't change.
 */

export const uid = () =>
  (typeof crypto !== 'undefined' && 'randomUUID' in crypto)
    ? crypto.randomUUID().slice(0, 12)
    : Math.random().toString(36).slice(2, 14)

const DEFAULT_PREFS: Prefs = { theme: 'system', sound: false, focusMin: 25, breakMin: 5, views: {} }

export function emptyState(): State {
  return { v: 1, rooms: [], sprints: [], things: [], spaces: [], columns: [], cards: [], events: [], prefs: { ...DEFAULT_PREFS } }
}

function makeCard(p: Partial<Card> & { title: string }, now = Date.now()): Card {
  return {
    id: uid(), spaceId: null, columnId: null, notes: '', due: null, time: null, labels: [], checklist: [],
    order: 0, createdAt: now, updatedAt: now, doneAt: null, archivedAt: null, ...p,
  }
}

function spaceWithColumns(name: string, color: number, order: number, now = Date.now()) {
  const space: Space = { id: uid(), name, color, order, createdAt: now, archivedAt: null }
  const columns: Column[] = ['To do', 'Doing', 'Done'].map((n, i) => ({ id: uid(), spaceId: space.id, name: n, order: i, done: i === 2 }))
  return { space, columns }
}

export function seed(now = Date.now()): State {
  const s = emptyState()
  const { space, columns } = spaceWithColumns('My first space', 5, 0, now)
  const [todo, doing, done] = columns
  s.spaces = [space]
  s.columns = columns
  s.cards = [
    makeCard({ title: 'Drag me to Doing', notes: 'Cards are sticky notes. Pick one up and drop it in another column. Tick the circle to finish it.', spaceId: space.id, columnId: todo.id, order: 0 }, now),
    makeCard({ title: 'Open me for details', notes: 'Dates, labels, steps and notes live here. Everything saves itself.', spaceId: space.id, columnId: todo.id, order: 1, checklist: [{ id: uid(), text: 'Add a checklist item', done: false }, { id: uid(), text: 'Tick it off', done: false }] }, now),
    makeCard({ title: 'Type in the dock to add or search', spaceId: space.id, columnId: doing.id, order: 0, labels: [5] }, now),
    makeCard({ title: 'Make your first card', spaceId: space.id, columnId: done.id, order: 0, doneAt: now }, now),
    makeCard({ title: 'Type a task above, like “Read case notes fri 5pm”', order: 0 }, now),
  ]
  return s
}

// ---------- state, subscriptions, undo ----------

let state: State = emptyState()
const listeners = new Set<() => void>()
let lastCoalesce = '', lastAt = 0

/*
 * Undo records what each action changed (entity before/after), not whole snapshots.
 * Undo puts back only those entities, so it reverts your own edit without wiping out
 * changes other people made in a shared space since then.
 */
type Table = 'spaces' | 'columns' | 'cards' | 'sprints' | 'things'
const TABLES: Table[] = ['spaces', 'columns', 'cards', 'sprints', 'things']
type Patch = Partial<Record<Table, Record<ID, unknown | null>>>
interface Step { before: Patch; after: Patch }
const undoStack: Step[] = []
const redoStack: Step[] = []

/** Everything that changed between two states, entity by entity. */
export type Delta = { [T in Table]: Pair<State[T][number]>[] }
export const deltaOf = (a: State, b: State): Delta => ({ spaces: changed(a.spaces, b.spaces), columns: changed(a.columns, b.columns), cards: changed(a.cards, b.cards), sprints: changed(a.sprints, b.sprints), things: changed(a.things, b.things) })

function stepOf(d: Delta): Step | null {
  const before: Patch = {}, after: Patch = {}
  let any = false
  for (const t of TABLES) for (const [was, now] of d[t]) {
    const id = (was ?? now)!.id
    ;(before[t] ??= {})[id] = was; (after[t] ??= {})[id] = now; any = true
  }
  return any ? { before, after } : null
}

export function applyPatch(s: State, p: Patch): State {
  const out = { ...s }
  for (const t of TABLES) {
    const ch = p[t]
    if (!ch) continue
    const left = new Map(Object.entries(ch)), list: { id: ID }[] = []
    for (const x of s[t] as { id: ID }[]) {
      if (!(x.id in ch)) { list.push(x); continue }
      left.delete(x.id)
      if (ch[x.id]) list.push(ch[x.id] as { id: ID })
    }
    for (const v of left.values()) if (v) list.push(v as { id: ID })
    ;(out as Record<Table, unknown>)[t] = list
  }
  return out
}

export type Source = 'local' | 'undo' | 'remote'
type OnChange = (prev: State, next: State, source: Source, delta: Delta) => void
const changeSubs = new Set<OnChange>()
/** For the sync engine: every state change, what it changed, and where it came from. */
export const onChange = (f: OnChange) => { changeSubs.add(f); return () => { changeSubs.delete(f) } }

const emit = () => listeners.forEach(l => l())
export const getState = () => state
export const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }
export const useAppState = () => useSyncExternalStore(subscribe, getState, getState)

/** Pure: history that was added at the end, or null if it was replaced. */
export function addedEvents(a: LogEvent[], b: LogEvent[]): LogEvent[] | null {
  if (a === b) return []
  const last = a.at(-1); if (!last) return b
  let i = b.length - 1; while (i >= 0 && b[i] !== last) i--
  // Long histories drop their oldest entries from memory (never from storage); that isn't a rewrite.
  return i < 0 || (i + 1 < a.length && b[0] !== a[a.length - i - 1]) ? null : b.slice(i + 1)
}
function setState(next: State, source: Source, delta = deltaOf(state, next)) {
  const prev = state
  state = next
  follow(next, delta.cards)
  const added = addedEvents(prev.events, next.events)
  for (const [was, now] of delta.cards) pending.cards.set((was ?? now)!.id, now)
  if (!added) pending.rewrite = true; else pending.events.push(...added)
  if (prev.spaces !== next.spaces || prev.columns !== next.columns || prev.sprints !== next.sprints || prev.things !== next.things || prev.rooms !== next.rooms || prev.prefs !== next.prefs) pending.meta = true
  persist(); emit()
  changeSubs.forEach(f => f(prev, next, source, delta))
}

function commit(next: State, coalesce = '') {
  const now = Date.now()
  const delta = deltaOf(state, next), step = stepOf(delta)
  const merge = coalesce && coalesce === lastCoalesce && now - lastAt < 1500 && undoStack.length
  if (step) {
    if (merge) {
      const last = undoStack[undoStack.length - 1]
      for (const t of TABLES) {
        for (const [id, v] of Object.entries(step.before[t] ?? {})) if (!(id in (last.before[t] ?? {}))) (last.before[t] ??= {})[id] = v
        Object.assign((last.after[t] ??= {}), step.after[t] ?? {})
      }
    } else {
      undoStack.push(step)
      if (undoStack.length > 200) undoStack.shift()
    }
    redoStack.length = 0
  }
  lastCoalesce = coalesce; lastAt = now
  setState(next, 'local', delta)
}

export function undo(): boolean {
  const step = undoStack.pop()
  if (!step) return false
  redoStack.push(step); lastCoalesce = ''
  setState(applyPatch(state, step.before), 'undo')
  return true
}
export function redo(): boolean {
  const step = redoStack.pop()
  if (!step) return false
  undoStack.push(step); lastCoalesce = ''
  setState(applyPatch(state, step.after), 'undo')
  return true
}

/** Changes that arrived from other people: applied, saved and shown, but never undone by our ⌘Z. */
export function applyRemote(next: State) { setState(next, 'remote') }
/** The same, given just what changed, so nothing else is looked at. */
export function applyDelta(d: Partial<Delta>, source: Source, events: LogEvent[] = []) {
  const full: Delta = { spaces: d.spaces ?? [], columns: d.columns ?? [], cards: d.cards ?? [], sprints: d.sprints ?? [], things: d.things ?? [] }
  if (!events.length && TABLES.every(t => !full[t].length)) return
  const step = stepOf(full), next = step ? applyPatch(state, step.after) : { ...state }
  if (events.length) { const last = state.events.at(-1)?.at ?? 0, all = [...state.events, ...events]; next.events = events.every((e, i) => e.at >= (events[i - 1]?.at ?? last)) ? all : all.sort((a, b) => a.at - b.at) }
  setState(next, source, full)
}

// ---------- persistence and other tabs ----------

let timer: ReturnType<typeof setTimeout> | undefined
let dirty = false
let pending = nothing()
const tab = uid()
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('desk') : null

function persist() {
  dirty = true
  clearTimeout(timer)
  timer = setTimeout(flush, 200)
}
export async function flush() {
  if (!dirty) return
  dirty = false
  const ch = pending, now = state; pending = nothing()
  // Other tabs are told exactly what changed, so they don't read everything again.
  if (await save(now, ch)) channel?.postMessage({ from: tab, cards: [...ch.cards], events: ch.rewrite ? null : ch.events, all: ch.rewrite ? now.events : undefined, meta: ch.meta ? { spaces: now.spaces, columns: now.columns, sprints: now.sprints, things: now.things, rooms: now.rooms, prefs: now.prefs } : undefined })
}

export async function init(): Promise<void> {
  const saved = await load()
  state = saved && saved.v === 1 ? { ...emptyState(), ...saved, prefs: { ...DEFAULT_PREFS, ...saved.prefs } } : seed()
  follow(state, null)
  if (!saved) { pending.meta = true; persist() }
  emit()
  if (channel) channel.onmessage = e => {
    const m = e.data as { from: string; cards?: [ID, Card | null][]; events?: LogEvent[] | null; all?: LogEvent[]; meta?: Partial<State> } | undefined
    if (!m || m.from === tab) return
    if (!m.cards) { void load().then(s => { if (s) { state = { ...emptyState(), ...s }; follow(state, null); emit() } }); return } // a tab from an older version
    // Anything we've changed ourselves in this moment and not saved yet stays ours.
    const theirs = m.cards.filter(([id]) => !pending.cards.has(id)), had = new Set(m.events?.map(x => x.id)), next = { ...applyPatch(state, { cards: Object.fromEntries(theirs) }), ...(pending.meta ? {} : m.meta) }
    if (m.all) next.events = m.all; else if (m.events?.length) next.events = [...state.events.filter(x => !had.has(x.id)), ...m.events]
    const cards = changed(state.cards, next.cards); state = next; follow(next, cards); emit()
  }
  if (typeof window !== 'undefined') {
    addEventListener('pagehide', () => { flush() })
    document.addEventListener('visibilitychange', () => { if (document.hidden) flush() })
  }
}

/** For tests. */
export function _reset(s: State) { state = s; follow(s, null); undoStack.length = 0; redoStack.length = 0; lastCoalesce = '' }
/** Direct, non-undoable change (sharing flags, joined spaces). */
export function patchDirect(next: State) { setState(next, 'local') }

// ---------- helpers ----------

/** How much history stays in memory. Storage keeps all of it. */
export const KEEP_EVENTS = 60_000
const log = (s: State, kind: EventKind, cardId: ID | null, text = ''): LogEvent[] => {
  const ev = [...s.events, { id: uid(), at: Date.now(), kind, cardId, text }]
  return ev.length > KEEP_EVENTS ? ev.slice(-KEEP_EVENTS) : ev
}
const patchCard = (s: State, id: ID, p: Partial<Card>): Card[] =>
  s.cards.map(c => (c.id === id ? { ...c, ...p, updatedAt: Date.now() } : c))

export const colsOf = (s: State, spaceId: ID) => s.columns.filter(c => c.spaceId === spaceId).sort((a, b) => a.order - b.order)
export const doneCol = (s: State, spaceId: ID) => s.columns.find(c => c.spaceId === spaceId && c.done)
export { cardById, cardsIn, cardsOf, countOf, dueBetween, finishedBetween, inDrawer, inSprint } from './find'
export const liveSpaces = (s: State) => s.spaces.filter(x => !x.archivedAt).sort((a, b) => a.order - b.order)
export const isDone = (c: Card) => c.doneAt != null

function orderAt(list: Card[], index: number): number {
  const prev = list[index - 1], next = list[index]
  if (prev && next) return (prev.order + next.order) / 2
  if (prev) return prev.order + 1
  if (next) return next.order - 1
  return 0
}

export function findSpace(s: State, query: string): Space | undefined {
  const q = query.trim().toLowerCase()
  if (!q) return
  const sp = liveSpaces(s)
  return sp.find(x => x.name.toLowerCase() === q)
    ?? sp.find(x => x.name.toLowerCase().startsWith(q))
    ?? sp.find(x => x.name.toLowerCase().split(/\s+/).some(w => w.startsWith(q)))
}

// ---------- actions ----------

/** The label colour fewest live spaces use, so neighbouring swatches differ. */
export function freshColor(s: State): number {
  const used = Array(8).fill(0)
  for (const x of liveSpaces(s)) used[x.color % 8]++
  const least = Math.min(...used)
  for (let k = 0; k < 8; k++) { const c = (s.spaces.length + k * 3) % 8; if (used[c] === least) return c }
  return 0
}
export function addSpace(name: string, preset?: Preset): ID {
  const s = state
  let { space, columns } = spaceWithColumns(name.trim(), freshColor(s), (liveSpaces(s).at(-1)?.order ?? -1) + 1)
  if (preset) { space = { ...space, ...(preset.mode ? { mode: preset.mode } : {}), ...(preset.fields ? { fields: preset.fields.map(f => ({ ...f, id: uid().slice(0, 8) })) } : {}) }; columns = preset.columns.map((n, i) => ({ id: uid(), spaceId: space.id, name: n, order: i, done: i === preset.columns.length - 1 })) }
  commit({ ...s, spaces: [...s.spaces, space], columns: [...s.columns, ...columns] })
  return space.id
}
/**
 * A new space from a template and what the person chose in "Make it yours": columns, fields, team tools, and
 * (if they kept them) the template's example cards, all in one step so one Undo takes it back.
 * Returns the space and the ids of its example cards, so they can be cleared together later.
 */
export function addSpaceFrom(name: string, preset: Preset, c: Choices): { id: ID; examples: ID[] } {
  const s = state, today = todayKey()
  const { space: base } = spaceWithColumns(name.trim(), freshColor(s), (liveSpaces(s).at(-1)?.order ?? -1) + 1)
  const space: Space = { ...base, ...(c.mode ? { mode: c.mode } : {}), ...(c.fields.length ? { fields: c.fields.map(f => ({ ...f, id: uid().slice(0, 8) })) } : {}) }
  const names = c.columns.map(n => n.trim()).filter(Boolean), cols = (names.length ? names : ['To do', 'Done'])
  const columns: Column[] = cols.map((n, i) => ({ id: uid(), spaceId: space.id, name: n, order: i, done: i === cols.length - 1 }))
  const now = Date.now()
  const cards: Card[] = !c.examples ? [] : (preset.examples ?? []).filter(e => e.c < columns.length).map((e, i) => makeCard({
    title: e.t, spaceId: space.id, columnId: columns[e.c].id, due: e.d != null ? addDays(today, e.d) : null, order: i,
    doneAt: columns[e.c].done ? now - 3600_000 : null,
  }, now - (i + 1) * 60_000))
  commit({ ...s, spaces: [...s.spaces, space], columns: [...s.columns, ...columns], cards: [...s.cards, ...cards], ...(c.view ? { prefs: { ...s.prefs, views: { ...s.prefs.views, [space.id]: c.view } } } : {}) })
  return { id: space.id, examples: cards.map(x => x.id) }
}
export const patchSpace = (id: ID, p: { key: string }) => commit({ ...state, spaces: state.spaces.map(x => (x.id === id ? { ...x, ...p } : x)) })
export function updateSpace(id: ID, p: Partial<Pick<Space, 'name' | 'color' | 'kind'>>) {
  commit({ ...state, spaces: state.spaces.map(x => (x.id === id ? { ...x, ...p } : x)) }, `space:${id}`)
}
export function archiveSpace(id: ID) {
  commit({ ...state, spaces: state.spaces.map(x => (x.id === id ? { ...x, archivedAt: Date.now() } : x)) })
}
export function restoreSpace(id: ID) {
  commit({ ...state, spaces: state.spaces.map(x => (x.id === id ? { ...x, archivedAt: null } : x)) })
}
export function deleteSpaceForever(id: ID) {
  const s = state
  commit({ ...s, spaces: s.spaces.filter(x => x.id !== id), columns: s.columns.filter(c => c.spaceId !== id), cards: s.cards.filter(c => c.spaceId !== id), things: s.things.filter(t => t.spaceId !== id) })
}

export function addColumn(spaceId: ID, name: string): ID {
  const s = state
  const cols = colsOf(s, spaceId)
  const d = cols.findIndex(c => c.done)
  // New columns go just before Done.
  const before = d >= 0 ? cols[d] : undefined
  const prev = d > 0 ? cols[d - 1] : d < 0 ? cols.at(-1) : undefined
  const order = before ? (prev ? (prev.order + before.order) / 2 : before.order - 1) : (prev?.order ?? -1) + 1
  const col: Column = { id: uid(), spaceId, name: name.trim() || 'New column', order, done: false }
  commit({ ...s, columns: [...s.columns, col] })
  return col.id
}
export function renameColumn(id: ID, name: string) {
  commit({ ...state, columns: state.columns.map(c => (c.id === id ? { ...c, name } : c)) }, `col:${id}`)
}
export function deleteColumn(id: ID) {
  const s = state
  const col = s.columns.find(c => c.id === id)
  if (!col || col.done) return
  const target = colsOf(s, col.spaceId).find(c => c.id !== id && !c.done)
  if (!target) return
  const base = (cardsIn(s, target.id).at(-1)?.order ?? -1) + 1
  let i = 0
  commit({
    ...s,
    columns: s.columns.filter(c => c.id !== id),
    cards: s.cards.map(c => (c.columnId === id ? { ...c, columnId: target.id, order: base + i++ } : c)),
  })
}

export interface NewCard { title: string; spaceId?: ID | null; columnId?: ID | null; due?: string | null; time?: string | null; atEnd?: boolean; sprintId?: ID | null }

export function addCard(p: NewCard): ID {
  const s = state
  const spaceId = p.spaceId ?? null
  let columnId = p.columnId ?? null
  if (spaceId && !columnId) columnId = colsOf(s, spaceId).find(c => !c.done)?.id ?? null
  const list = cardsIn(s, columnId, spaceId)
  const now = new Date()
  const col = columnId ? s.columns.find(c => c.id === columnId) : undefined
  const card = makeCard({
    title: p.title.trim(), spaceId, columnId, due: p.due ?? null, time: p.time ?? null, sprintId: p.sprintId ?? (spaceId ? activeSprint(s, spaceId)?.id ?? null : null),
    order: p.atEnd ? orderAt(list, list.length) : orderAt(list, 0),
    doneAt: col?.done ? now.getTime() : null,
    lucky: now.getHours() % 12 === 11 && now.getMinutes() === 11 ? true : undefined,
  })
  commit({ ...s, cards: [...s.cards, card], events: log(s, 'create', card.id, col?.name ?? 'Inbox') })
  return card.id
}

type Editable = Partial<Pick<Card, 'title' | 'notes' | 'due' | 'time' | 'labels' | 'checklist' | 'points' | 'priority' | 'sprintId' | 'assignee' | 'next' | 'handoff' | 'start' | 'blockedBy' | 'goalId' | 'repeat' | 'files' | 'askedBy' | 'approval'>> & { [f: `f:${string}`]: FieldValue | undefined }
export function updateCard(id: ID, p: Editable) {
  const s = state
  const key = `card:${id}:${Object.keys(p).join(',')}`
  const prev = cardById(s, id)
  // What was planned and who has it are worth remembering; every keystroke in a title isn't.
  let events = s.events
  const note = (k: EventKind, t: string) => { events = log({ ...s, events }, k, id, t) }
  if (prev && p.assignee !== undefined && (prev.assignee ?? null) !== p.assignee) note('assign', p.assignee ?? '')
  if (prev && p.due !== undefined && prev.due !== p.due) note('due', p.due ?? '')
  if (prev && p.points !== undefined && (prev.points ?? null) !== (p.points ?? null)) note('points', String(p.points ?? ''))
  commit({ ...s, cards: patchCard(s, id, p), events }, key)
}

/** Something that happened to a card, for its history. */
export function logCard(kind: EventKind, id: ID, text: string) { setState({ ...state, events: log(state, kind, id, text) }, 'local') }

/** Move to a column (or Inbox when columnId is null) at a position. */
export function moveCard(id: ID, columnId: ID | null, index: number, spaceId?: ID | null) {
  const before = cardById(state, id)
  const s = state
  const card = cardById(s, id)
  if (!card) return
  const col = columnId ? s.columns.find(c => c.id === columnId) : undefined
  const sp = col ? col.spaceId : (spaceId ?? null)
  const list = cardsIn(s, columnId, sp).filter(c => c.id !== id)
  const order = orderAt(list, Math.max(0, Math.min(index, list.length)))
  const wasDone = isDone(card)
  const nowDone = col ? col.done : wasDone
  let events = s.events
  if (card.columnId !== columnId) events = log({ ...s, events }, 'move', id, col?.name ?? 'Inbox')
  if (nowDone !== wasDone) events = log({ ...s, events }, nowDone ? 'done' : 'reopen', id)
  commit({
    ...s,
    cards: comesBack(s, card, !wasDone && nowDone, card.columnId, patchCard(s, id, { columnId, spaceId: sp, order, doneAt: nowDone ? (card.doneAt ?? Date.now()) : null, ...(nowDone && card.next ? { next: null } : {}), ...(before?.spaceId !== sp ? { sprintId: null, goalId: null } : {}), ...(!wasDone && nowDone && card.repeat ? { repeat: null } : {}) })),
    events,
  })
}

/** Finishing something that repeats leaves the next one in its place. One undo takes both back. */
function comesBack(s: State, c: Card, finished: boolean, columnId: ID | null, cards: Card[]): Card[] {
  if (!finished || !c.repeat) return cards
  const today = todayKey(), due = nextDay(c.repeat, c.due ?? today, today); if (!due) return cards
  const gap = c.start && c.due ? daysBetween(c.start, c.due) : 0, now = Date.now()
  return [...cards, { ...c, id: uid(), columnId: columnId ?? null, due, start: c.start ? addDays(due, -gap) : null, createdAt: now, updatedAt: now, doneAt: null, next: null, handoff: null, checklist: c.checklist.map(x => ({ ...x, id: uid(), done: false })), sprintId: c.sprintId && s.sprints.find(x => x.id === c.sprintId)?.status === 'active' ? c.sprintId : null }]
}

export function toggleDone(id: ID) {
  const s = state
  const card = cardById(s, id)
  if (!card) return
  if (card.spaceId) {
    const target = isDone(card) ? colsOf(s, card.spaceId).find(c => !c.done) : doneCol(s, card.spaceId)
    if (target) return moveCard(id, target.id, 0)
  }
  const done = !isDone(card)
  commit({ ...s, cards: comesBack(s, card, done, card.columnId, patchCard(s, id, { doneAt: done ? Date.now() : null, ...(done && card.next ? { next: null } : {}), ...(done && card.repeat ? { repeat: null } : {}) })), events: log(s, done ? 'done' : 'reopen', id) })
}

export function archiveCard(id: ID) {
  const s = state
  commit({ ...s, cards: patchCard(s, id, { archivedAt: Date.now() }), events: log(s, 'archive', id) })
}
export function restoreCard(id: ID) {
  const s = state
  const card = cardById(s, id)
  if (!card) return
  // If its space or column is gone, it comes back to the Inbox.
  const colOk = !card.columnId || s.columns.some(c => c.id === card.columnId)
  const spaceOk = !card.spaceId || s.spaces.some(x => x.id === card.spaceId && !x.archivedAt)
  const p: Partial<Card> = colOk && spaceOk ? { archivedAt: null } : { archivedAt: null, spaceId: null, columnId: null, sprintId: null }
  commit({ ...s, cards: patchCard(s, id, p), events: log(s, 'restore', id) })
}
export function deleteCardForever(id: ID) {
  commit({ ...state, cards: state.cards.filter(c => c.id !== id) })
}
/** Remove several cards in one step (one Undo brings them all back). */
export function removeCards(ids: ID[]) { const out = new Set(ids); commit({ ...state, cards: state.cards.filter(c => !out.has(c.id)) }) }

/** Reschedule several cards at once (one undo step). */
export function setDueMany(ids: ID[], due: string) {
  const pick = new Set(ids), now = Date.now()
  commit({ ...state, cards: state.cards.map(c => (pick.has(c.id) ? { ...c, due, updatedAt: now } : c)) })
}

export function logFocus(minutes: number, cardId: ID | null = null) {
  const s = state
  // Not undoable: it records something that happened.
  setState({ ...s, events: log(s, 'focus', cardId, String(minutes)) }, 'local')
}

export function setPref<K extends keyof Prefs>(k: K, v: Prefs[K]) {
  setState({ ...state, prefs: { ...state.prefs, [k]: v } }, 'local')
}

// ---------- rooms (Phase 2) ----------

export const newRoomId = () => 'r' + Array.from({ length: 11 }, () => 'abcdefghijkmnpqrstuvwxyz23456789'[Math.floor(Math.random() * 32)]).join('')

/** Remember a room locally so it shows in the sidebar. Not undoable. */
export function rememberRoom(id: string, name: string) {
  const prev = state.rooms.find(r => r.id === id)
  if (prev && prev.name === name && Date.now() - prev.at < 60000) return
  setState({ ...state, rooms: [{ id, name, at: Date.now() }, ...state.rooms.filter(r => r.id !== id)].slice(0, 30) }, 'local')
}
export function forgetRoom(id: string) {
  setState({ ...state, rooms: state.rooms.filter(r => r.id !== id) }, 'local')
}
export function linkRoom(spaceId: ID, roomId: string) {
  commit({ ...state, spaces: state.spaces.map(x => (x.id === spaceId ? { ...x, roomId } : x)) })
}

// ---------- agile (Phase 3) ----------

export const activeSprint = (s: State, spaceId: ID) => s.sprints.find(x => x.spaceId === spaceId && x.status === 'active')
export const sprintsOf = (s: State, spaceId: ID) => s.sprints.filter(x => x.spaceId === spaceId)

export function setSpaceMode(id: ID, mode: 'simple' | 'team') {
  commit({ ...state, spaces: state.spaces.map(x => (x.id === id ? { ...x, mode } : x)) })
}
export function setWip(columnId: ID, wip: number | null) {
  commit({ ...state, columns: state.columns.map(c => (c.id === columnId ? { ...c, wip } : c)) })
}

export function addSprint(spaceId: ID): ID {
  const s = state
  const mine = sprintsOf(s, spaceId)
  const last = [...mine].sort((a, b) => a.end.localeCompare(b.end)).at(-1)
  const start = last && last.end >= todayKey() ? addDays(last.end, 1) : todayKey()
  const sp: Sprint = { id: uid(), spaceId, name: `Sprint ${mine.length + 1}`, goal: '', start, end: addDays(start, 13), status: 'planned' }
  commit({ ...s, sprints: [...s.sprints, sp] })
  return sp.id
}
export function updateSprint(id: ID, p: Partial<Pick<Sprint, 'name' | 'goal' | 'start' | 'end' | 'retro'>>) {
  commit({ ...state, sprints: state.sprints.map(x => (x.id === id ? { ...x, ...p } : x)) }, `sprint:${id}:${Object.keys(p).join()}`)
}
export function startSprint(id: ID) {
  const s = state
  const sp = s.sprints.find(x => x.id === id)
  if (!sp || activeSprint(s, sp.spaceId)) return false
  const cards = inSprint(s, id)
  const committed = cards.reduce((n, c) => n + (c.points ?? 0), 0)
  commit({ ...s, sprints: s.sprints.map(x => (x.id === id ? { ...x, status: 'active', start: x.start < todayKey() ? todayKey() : x.start, committed } : x)) })
  return true
}
/** Close a sprint. Unfinished cards go to the backlog or to another sprint. */
export function completeSprint(id: ID, moveTo: ID | null, retro = '') {
  const s = state
  const sp = s.sprints.find(x => x.id === id)
  if (!sp) return
  const cards = inSprint(s, id)
  const completed = cards.filter(c => c.doneAt).reduce((n, c) => n + (c.points ?? 0), 0)
  commit({
    ...s,
    sprints: s.sprints.map(x => (x.id === id ? { ...x, status: 'closed', closedAt: Date.now(), retro, completed, end: x.end > todayKey() ? todayKey() : x.end } : x)),
    cards: s.cards.map(c => (c.sprintId === id && !c.doneAt ? { ...c, sprintId: moveTo, updatedAt: Date.now() } : c)),
  })
}

// ---------- everything else a space can hold: goals, views, docs, decisions, forms ----------

export const thingsOf = (s: State, spaceId: ID | null, type: ThingType) => s.things.filter(t => t.type === type && t.spaceId === spaceId && !t.archivedAt).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt)
export const thingById = (s: State, id: ID | null | undefined) => (id ? s.things.find(t => t.id === id) : undefined)
export function addThing(type: ThingType, spaceId: ID | null, name: string, data: Thing['data'] = {}, by: ID | null = null): ID {
  const now = Date.now(), t: Thing = { id: uid(), spaceId, type, name, order: (thingsOf(state, spaceId, type).at(-1)?.order ?? -1) + 1, createdAt: now, updatedAt: now, by, data }
  commit({ ...state, things: [...state.things, t] }); return t.id
}
export function updateThing(id: ID, p: Partial<Pick<Thing, 'name' | 'order' | 'data' | 'archivedAt'>>) {
  commit({ ...state, things: state.things.map(t => (t.id === id ? { ...t, ...p, data: p.data ? { ...t.data, ...p.data } : t.data, updatedAt: Date.now() } : t)) }, `thing:${id}:${Object.keys(p.data ?? p).join()}`)
}
export function deleteThing(id: ID) {
  const t = thingById(state, id); if (!t) return
  commit({ ...state, things: state.things.filter(x => x.id !== id), cards: t.type === 'goal' ? state.cards.map(c => (c.goalId === id ? { ...c, goalId: null } : c)) : state.cards })
}
/** The same change to many cards at once: one step to undo. */
export function updateMany(ids: ID[], p: Editable) {
  const pick = new Set(ids), now = Date.now(); let events = state.events
  for (const id of ids) { const c = cardById(state, id); if (!c) continue; if (p.assignee !== undefined && (c.assignee ?? null) !== p.assignee) events = log({ ...state, events }, 'assign', id, p.assignee ?? ''); if (p.due !== undefined && c.due !== p.due) events = log({ ...state, events }, 'due', id, p.due ?? '') }
  commit({ ...state, cards: state.cards.map(c => (pick.has(c.id) ? { ...c, ...p, updatedAt: now } : c)), events })
}
export function archiveMany(ids: ID[]) { const pick = new Set(ids), now = Date.now(); let events = state.events; for (const id of ids) events = log({ ...state, events }, 'archive', id); commit({ ...state, cards: state.cards.map(c => (pick.has(c.id) ? { ...c, archivedAt: now, updatedAt: now } : c)), events }) }
export function moveMany(ids: ID[], columnId: ID) {
  const col = state.columns.find(c => c.id === columnId); if (!col) return
  let order = (cardsIn(state, columnId).at(-1)?.order ?? -1) + 1, events = state.events; const pick = new Map(ids.map(id => [id, order++])), now = Date.now()
  for (const id of ids) { const c = cardById(state, id); if (c && c.columnId !== columnId) { events = log({ ...state, events }, 'move', id, col.name); if (col.done !== isDone(c)) events = log({ ...state, events }, col.done ? 'done' : 'reopen', id) } }
  commit({ ...state, cards: state.cards.map(c => (pick.has(c.id) && c.columnId !== columnId ? { ...c, columnId, spaceId: col.spaceId, order: pick.get(c.id)!, doneAt: col.done ? c.doneAt ?? now : null, updatedAt: now } : c)), events })
}
/** Make a sheet of tracing paper real: all its changes at once, as if each had been done by hand. `rest` is what's left on the sheet. */
export function pressDown(cards: Record<ID, Partial<Card>>, added: Card[], sheet: ID, rest: Thing['data'] | null) {
  let events = state.events; const now = Date.now(), cols = new Map(state.columns.map(c => [c.id, c]))
  const next = state.cards.map(c => {
    const p = cards[c.id]; if (!p) return c
    const col = p.columnId ? cols.get(p.columnId) : undefined, done = col ? (col.done ? c.doneAt ?? now : null) : c.doneAt
    if (col && p.columnId !== c.columnId) { events = log({ ...state, events }, 'move', c.id, col.name); if (!!done !== isDone(c)) events = log({ ...state, events }, done ? 'done' : 'reopen', c.id) }
    if (p.due !== undefined && p.due !== c.due) events = log({ ...state, events }, 'due', c.id, p.due ?? '')
    if (p.assignee !== undefined && (p.assignee ?? null) !== (c.assignee ?? null)) events = log({ ...state, events }, 'assign', c.id, p.assignee ?? '')
    return { ...c, ...p, doneAt: done, updatedAt: now }
  })
  for (const c of added) events = log({ ...state, events }, 'create', c.id, cols.get(c.columnId ?? '')?.name ?? '')
  commit({ ...state, cards: [...next, ...added.map(c => ({ ...c, createdAt: now, updatedAt: now, doneAt: cols.get(c.columnId ?? '')?.done ? now : null }))], events, things: rest ? state.things.map(t => (t.id === sheet ? { ...t, data: rest, updatedAt: now } : t)) : state.things.filter(t => t.id !== sheet) })
}
export function setFields(spaceId: ID, fields: Field[]) { commit({ ...state, spaces: state.spaces.map(x => (x.id === spaceId ? { ...x, fields } : x)) }, `fields:${spaceId}`) }

// ---------- import (Phase 4) ----------

export interface ImportedCard { title: string; notes?: string; due?: string | null; column: number; labels?: number[]; checklist?: { text: string; done: boolean }[]; start?: string | null; priority?: number; points?: number | null; createdAt?: number | null; doneAt?: number | null; /** Its name where it came from, and the names of what it waits for. */ key?: string; waits?: string[]; /** Which of the plan's goals. */ goal?: number; fields?: Record<string, string> }

/** Create a whole space from imported data, in one undoable step. */
export function importSpace(name: string, columns: string[], doneIndex: number, cards: ImportedCard[], extra: { goals?: { name: string; why: string; due: string | null }[]; fields?: string[] } = {}): ID {
  const s = state, now = Date.now()
  const space: Space = { id: uid(), name: name.trim().slice(0, 60) || 'Imported', color: s.spaces.length % 8, order: (liveSpaces(s).at(-1)?.order ?? -1) + 1, createdAt: now, archivedAt: null }
  const fields = (extra.fields ?? []).slice(0, 40).map(n => ({ id: uid().slice(0, 8), name: n.slice(0, 60), type: 'text' as const })), goals: Thing[] = (extra.goals ?? []).map((g, i) => ({ id: uid(), spaceId: space.id, type: 'goal', name: g.name.slice(0, 200), order: i, createdAt: now, updatedAt: now, data: { why: g.why.slice(0, 5000), due: g.due } }))
  if (fields.length) space.fields = fields; if (cards.some(c => c.points != null)) space.mode = 'team'
  const cols: Column[] = columns.map((n, i) => ({ id: uid(), spaceId: space.id, name: n.slice(0, 40) || `Column ${i + 1}`, order: i, done: i === doneIndex }))
  const counts = cols.map(() => 0)
  const made = cards.map(c => {
    const col = cols[Math.min(Math.max(0, c.column), cols.length - 1)]
    return makeCard({
      ...(c.start ? { start: c.start } : {}), ...(c.priority ? { priority: c.priority } : {}), ...(c.points != null ? { points: c.points } : {}), ...(c.goal != null && goals[c.goal] ? { goalId: goals[c.goal].id } : {}), ...(c.createdAt ? { createdAt: c.createdAt } : {}),
      ...Object.fromEntries(Object.entries(c.fields ?? {}).flatMap(([n, v]) => { const f = fields.find(x => x.name === n.slice(0, 60)); return f ? [[`f:${f.id}`, v]] : [] })),
      title: c.title.slice(0, 500), notes: c.notes ?? '', due: c.due ?? null, labels: c.labels ?? [], spaceId: space.id, columnId: col.id,
      order: counts[cols.indexOf(col)]++, doneAt: col.done ? c.doneAt ?? now : null,
      checklist: (c.checklist ?? []).map(x => ({ id: uid(), text: x.text.slice(0, 300), done: x.done })),
    }, now)
  })
  const named = new Map(cards.map((c, i) => [c.key, made[i].id])); cards.forEach((c, i) => { const w = [...new Set((c.waits ?? []).map(k => named.get(k)).filter((x): x is string => !!x && x !== made[i].id))].slice(0, 60); if (w.length) made[i].blockedBy = w })
  commit({ ...s, things: [...s.things, ...goals], spaces: [...s.spaces, space], columns: [...s.columns, ...cols], cards: [...s.cards, ...made], events: [...s.events, ...made.map(c => ({ id: uid(), at: now, kind: 'create' as const, cardId: c.id, text: 'Imported' })), ...made.filter(c => c.doneAt).map(c => ({ id: uid(), at: c.doneAt!, kind: 'done' as const, cardId: c.id, text: '' }))].sort((a, b) => a.at - b.at) })
  return space.id
}

/** Replace everything with a backup. Undoable. */
export function restoreBackup(b: Pick<State, 'spaces' | 'columns' | 'cards' | 'events'> & Partial<Pick<State, 'sprints' | 'things'>>) {
  commit({ ...state, spaces: b.spaces, columns: b.columns, cards: b.cards, events: b.events, sprints: b.sprints ?? [], things: b.things ?? [] })
}

// ---------- sample workspace ----------
export { hasSample }
/** Add the sample workspace next to your own data. Undoable. Returns the space to show first. */
export function loadSample(): ID {
  commit(withSample(state))
  return state.spaces.find(x => x.name === 'Strategy case comp' && x.id.startsWith('demo-'))!.id
}
export function removeSample() { commit(withoutSample(state)) }
