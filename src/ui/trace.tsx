/*
 * Tracing paper. Lay a see-through sheet over a board and move things about: nothing underneath
 * changes. What's different shows through. Press down all of it, or one card, or throw it away. In a
 * shared space others can look at the same sheet and draw on it too. It's also the only place anything
 * automatic may suggest a plan: AI draws here, people press it down.
 */
import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { AI_MESSAGE, AiFail, ai, aiName, aiWho, planInput } from '../lib/ai'
import { addThing, cardById, colsOf, deleteThing, getState, pressDown, thingById, thingsOf, uid, undo, updateThing, useAppState } from '../lib/store'
import { getAuth } from '../lib/auth'
import { formatDue } from '../lib/dates'
import { canEdit, membersOf } from '../lib/sync'
import type { Card, ID, State, Thing } from '../lib/types'
import { feel } from '../lib/feel'
import { HoldButton, Icon } from './bits'
import { toast } from './ui'

type Set = Partial<Pick<Card, 'columnId' | 'order' | 'due' | 'start' | 'assignee' | 'priority' | 'points' | 'goalId' | 'title'>>
export interface SheetData { cards: Record<ID, Set>; added: Card[]; why?: string; from?: string }
const KEY = 'desk:trace'
let on: Record<ID, ID> = (() => { try { return JSON.parse(sessionStorage.getItem(KEY) ?? '{}') } catch { return {} } })()
const subs = new Set<() => void>(), put = (v: Record<ID, ID>) => { on = v; try { sessionStorage.setItem(KEY, JSON.stringify(v)) } catch { /* only for this visit then */ } subs.forEach(f => f()) }
// Kept by id, so two people sketching at once both keep what they drew.
const listed = (a: unknown): Card[] => (Array.isArray(a) ? a : Object.values((a ?? {}) as Record<ID, Card>)).sort((x, y) => x.createdAt - y.createdAt), byId = (l: Card[]) => Object.fromEntries(l.map(c => [c.id, c]))
const dataOf = (t: Thing): SheetData => ({ ...(t.data as Partial<SheetData>), cards: t.data.cards ?? {}, added: listed(t.data.added) })
/** The sheet lying over this space right now, if any. */
export const sheetOn = (space: ID | null | undefined): Thing | null => { const t = space ? thingById(getState(), on[space]) : undefined; return t && !t.archivedAt ? t : null }
export const lay = (space: ID, sheet: ID | null) => { const n = { ...on }; if (sheet) n[space] = sheet; else delete n[space]; put(n); feel(sheet ? 'stick' : 'peel') }

/** Pure: the board as it would be with this sheet pressed down. */
export function through(s: State, t: Thing): State {
  const d = dataOf(t), done = new Set(colsOf(s, t.spaceId!).filter(c => c.done).map(c => c.id))
  const cards = s.cards.map(c => { const p = d.cards[c.id]; if (!p) return c; const n = { ...c, ...p }; if (p.columnId !== undefined) n.doneAt = p.columnId && done.has(p.columnId) ? c.doneAt ?? t.updatedAt : null; return n })
  return { ...s, cards: [...cards, ...d.added] }
}
/** Pure: in words, what a sheet would do to a card. */
export function differs(s: State, c: Card, p: Set): string[] {
  const out: string[] = [], col = (id: ID | null | undefined) => s.columns.find(x => x.id === id)?.name ?? 'nowhere'
  if (p.columnId !== undefined && p.columnId !== c.columnId) out.push(`was in ${col(c.columnId)}`)
  if (p.due !== undefined && p.due !== c.due) out.push(`was ${c.due ? formatDue(c.due) : 'undated'}`)
  if (p.assignee !== undefined && (p.assignee ?? null) !== (c.assignee ?? null)) out.push(`was ${c.assignee ? membersOf(c.spaceId ?? '').find(m => m.id === c.assignee)?.name ?? 'someone’s' : 'nobody’s'}`)
  if (p.priority !== undefined && (p.priority ?? 0) !== (c.priority ?? 0)) out.push('different priority')
  if (p.points !== undefined && (p.points ?? null) !== (c.points ?? null)) out.push(`was ${c.points ?? 'no'} points`)
  if (p.title !== undefined && p.title !== c.title) out.push(`was “${c.title}”`)
  return out
}
const changedIn = (s: State, d: SheetData) => Object.entries(d.cards).filter(([id, p]) => { const c = cardById(s, id); return c && differs(s, c, p).length })

const Traced = createContext<State | null>(null)
/** The state to draw from: the real one, or the one seen through the sheet. */
export const useSeen = () => { const s = useAppState(), t = useContext(Traced); return t ?? s }
export function Trace({ space, children }: { space: ID; children: React.ReactNode }) {
  const s = useAppState(), id = useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => on[space] ?? null, () => null), t = thingById(s, id), sheet = t && !t.archivedAt ? t : null
  const seen = useMemo(() => (sheet ? through(s, sheet) : null), [s, sheet])
  return <Traced.Provider value={seen}>{sheet && <TraceBar sheet={sheet} />}<div className={sheet ? 'traced' : 'untraced'}>{children}</div></Traced.Provider>
}

/** Change a card, on the sheet if there is one. False if there isn't, so do it for real. */
export function onSheet(card: ID, p: Set): boolean {
  const real = cardById(getState(), card), all = Object.keys(on), space = real?.spaceId ?? all.find(sp => { const t = sheetOn(sp); return t && dataOf(t).added.some(c => c.id === card) }), t = sheetOn(space)
  if (!t) return false
  const d = dataOf(t)
  if (!real) updateThing(t.id, { data: { added: byId(d.added.map(c => (c.id === card ? { ...c, ...p } : c))) } })
  else { const next = { ...d.cards[card], ...p }; for (const k of Object.keys(next) as (keyof Set)[]) if (k !== 'order' && (next[k] ?? null) === (real[k] ?? null)) delete next[k]; const cards = { ...d.cards, [card]: next }; if (!Object.keys(next).some(k => k !== 'order') && next.order === undefined) delete cards[card]; updateThing(t.id, { data: { cards } }) }
  return true
}
export function addOnSheet(space: ID, columnId: ID, title: string): boolean {
  const t = sheetOn(space); if (!t) return false
  const now = Date.now(), c: Card = { id: uid(), spaceId: space, columnId, title, notes: '', due: null, time: null, labels: [], checklist: [], order: now, createdAt: now, updatedAt: now, doneAt: null, archivedAt: null }
  updateThing(t.id, { data: { added: byId([...dataOf(t).added, c]) } }); return true
}
/** Press it down: what was sketched becomes real, in one step that can be undone. */
export function press(t: Thing, only?: ID) {
  const d = dataOf(t), cards = only ? Object.fromEntries(Object.entries(d.cards).filter(([id]) => id === only)) : d.cards, added = only ? d.added.filter(c => c.id === only) : d.added
  const rest: SheetData = { ...d, cards: Object.fromEntries(Object.entries(d.cards).filter(([id]) => !(id in cards))), added: d.added.filter(c => !added.includes(c)) }, empty = !Object.keys(rest.cards).length && !rest.added.length
  pressDown(cards, added, t.id, empty ? null : { ...rest, added: byId(rest.added) }); feel('drop'); if (empty && t.spaceId) put(Object.fromEntries(Object.entries(on).filter(([, v]) => v !== t.id)))
  toast(only ? 'Pressed down' : `${Object.keys(cards).length + added.length} pressed down`, undo)
}

/** What a sheet changes about one card, under the card. */
export function TraceMark({ c }: { c: Card }) {
  const s = useAppState(), t = useContext(Traced) ? sheetOn(c.spaceId) : null; if (!t) return null
  const d = dataOf(t), real = cardById(s, c.id), p = d.cards[c.id], says = real && p ? differs(s, real, p) : real ? [] : ['new']
  if (!says.length) return null
  const stop = (e: React.SyntheticEvent) => e.stopPropagation()
  return <div className="tmark" role="group" aria-label="Changed on tracing paper"><span>{says.join(', ')}</span><button aria-label="Press this one down" title="Press this one down" onPointerDown={stop} onKeyDown={stop} onClick={e => { stop(e); press(t, c.id) }}><Icon n="checks" s={13} /></button><button aria-label="Put this one back" title="Put this one back" onPointerDown={stop} onKeyDown={stop} onClick={e => { stop(e); updateThing(t.id, { data: real ? { cards: Object.fromEntries(Object.entries(d.cards).filter(([id]) => id !== c.id)) } : { added: byId(d.added.filter(x => x.id !== c.id)) } }); feel('peel') }}><Icon n="undo" s={13} /></button></div>
}
function TraceBar({ sheet }: { sheet: Thing }) {
  const s = useAppState(), d = dataOf(sheet), n = changedIn(s, d).length + d.added.length, can = !s.spaces.find(x => x.id === sheet.spaceId)?.shared || canEdit(sheet.spaceId!)
  return (
    <div className="tracebar" role="status">
      <span className="tb-n"><input value={sheet.name} aria-label="Name of this sheet" onChange={e => updateThing(sheet.id, { name: e.target.value.slice(0, 80) })} /><small>{d.from ? `${d.from} drew this. ` : ''}{n ? `${n} ${n === 1 ? 'thing is' : 'things are'} different.` : 'Move things about. Nothing underneath changes.'}</small>{d.why && <small className="tb-why">{d.why}</small>}</span>
      <button className="btn ghost" onClick={() => lay(sheet.spaceId!, null)}>Lift it off</button>
      <HoldButton onDone={() => { const sp = sheet.spaceId!; deleteThing(sheet.id); lay(sp, null); toast('Thrown away', undo) }}>Hold to throw away</HoldButton>
      {can && <button className="btn primary" disabled={!n} onClick={() => press(sheet)}>Press it down</button>}
    </div>
  )
}
/** In the bar above a board: start a sheet, or pick up one that's lying about. */
export function TraceStart({ space }: { space: ID }) {
  const s = useAppState(), [open, setOpen] = useState(false), sheets = thingsOf(s, space, 'sheet'), now = useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => on[space] ?? null, () => null)
  const [ask, setAsk] = useState(false), [want, setWant] = useState(''), [busy, setBusy] = useState(false), [can, setCan] = useState(false); useEffect(() => { void aiWho().then(w => setCan(!!w)) }, [])
  const draw = async () => {
    setBusy(true)
    try {
      const r = await ai<{ why: string; changes: { id: string; column: string; due: string; priority: string }[]; added: { title: string; column: string }[] }>('plan', planInput(s, space, want.trim() || 'A calmer plan: spread what’s due, most important first.')), st = getState(), cols = colsOf(st, space), col = (n: string) => cols.find(c => c.name.toLowerCase() === n?.trim().toLowerCase()), cards: Record<ID, Set> = {}, added: Card[] = []
      for (const x of r.changes.slice(0, 40)) { const c = cardById(st, x.id), p: Set = {}; if (!c || c.spaceId !== space) continue; const to = col(x.column), pr = ['none', 'low', 'medium', 'high', 'urgent'].indexOf(x.priority); if (to && to.id !== c.columnId) p.columnId = to.id; if (/^\d{4}-\d\d-\d\d$/.test(x.due ?? '') && x.due !== c.due) p.due = x.due; if (pr >= 0 && pr !== (c.priority ?? 0)) p.priority = pr; if (Object.keys(p).length) cards[c.id] = p }
      for (const [i, x] of r.added.slice(0, 8).entries()) { const now = Date.now() + i; added.push({ id: uid(), spaceId: space, columnId: (col(x.column) ?? cols.find(c => !c.done))?.id ?? null, title: x.title.slice(0, 200), notes: '', due: null, time: null, labels: [], checklist: [], order: now, createdAt: now, updatedAt: now, doneAt: null, archivedAt: null }) }
      if (!Object.keys(cards).length && !added.length) toast(r.why || 'Nothing it would change'); else { lay(space, addThing('sheet', space, want.trim().slice(0, 60) || 'A calmer plan', { cards, added: byId(added), why: r.why.slice(0, 600), from: 'AI' }, getAuth()?.user.id)); setAsk(false); setOpen(false); setWant('') }
    } catch (e) { toast(e instanceof AiFail ? AI_MESSAGE[e.code] : AI_MESSAGE.failed) }
    setBusy(false)
  }
  const fresh = () => { setOpen(false); lay(space, addThing('sheet', space, 'What if', { cards: {}, added: {} }, getAuth()?.user.id)) }
  if (now && sheets.some(x => x.id === now)) return null
  return <span className="vmenu"><button className={'vb' + (sheets.length ? ' has' : '')} aria-expanded={open} title="Try a plan without changing anything" onClick={() => (sheets.length || can ? setOpen(!open) : fresh())}>Tracing paper{sheets.length > 0 && <b className="num">{sheets.length}</b>}</button>{open && <div className="pop vpop"><div className="pick list">{sheets.map(x => <button key={x.id} onClick={() => { setOpen(false); lay(space, x.id) }}>{x.name || 'A sheet'}<small>{Object.keys(dataOf(x).cards).length + dataOf(x).added.length}</small></button>)}<button onClick={fresh}><Icon n="plus" s={14} />A fresh sheet</button>{can && !ask && <button onClick={() => setAsk(true)}>Have AI sketch a plan…</button>}</div>{ask && <form className="askplan" onSubmit={e => { e.preventDefault(); void draw() }}><input className="input" autoFocus placeholder="What should it do?" aria-label="What the plan should do" value={want} maxLength={300} onChange={e => setWant(e.target.value)} /><button className="btn primary" disabled={busy}>{busy ? 'Sketching…' : 'Sketch it'}</button><p className="ai-note">Shares this board’s open cards with {aiName()}. It only draws; you decide.</p></form>}</div>}</span>
}
