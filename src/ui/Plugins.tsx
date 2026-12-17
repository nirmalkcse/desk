/* Plugins in a space: running them in their sealed frames, and adding one. What they suggest lands on tracing paper. */
import { useEffect, useRef, useState } from 'react'
import { addThing, cardById, cardsOf, colsOf, deleteThing, getState, setPref, thingsOf, uid, undo, updateThing, useAppState } from '../lib/store'
import { getAuth } from '../lib/auth'
import { apiUrl } from '../lib/server'
import { canEdit, membersOf, roleOf, useSync } from '../lib/sync'
import type { Card, ID, State, Thing } from '../lib/types'
import { feel } from '../lib/feel'
import { HoldButton, Icon } from './bits'
import { go } from './route'
import { lay } from './trace'
import { setUI, toast } from './ui'

export const pluginsOn = (s: State, space: ID) => thingsOf(s, space, 'plugin')
/** Exactly what a plugin is shown: no notes, comments, files or people's addresses unless it asked and was allowed. */
function boardFor(s: State, space: ID, can: string[], keep: unknown) {
  const cols = colsOf(s, space), theme = document.documentElement.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
  return { theme, keep: keep ?? null, columns: cols.map(c => ({ id: c.id, name: c.name, done: c.done })), people: can.includes('people') ? membersOf(space).map(m => ({ id: m.id, name: m.name })) : [], cards: cardsOf(s, space).map(c => ({ id: c.id, title: c.title, column: c.columnId, due: c.due, start: c.start ?? null, priority: c.priority ?? 0, points: c.points ?? null, done: !!c.doneAt, doneAt: c.doneAt, createdAt: c.createdAt, waitsFor: c.blockedBy ?? [], ...(can.includes('people') ? { assignee: c.assignee ?? null } : {}), ...(can.includes('notes') ? { notes: c.notes } : {}) })) }
}
type Plan = { name?: unknown; why?: unknown; changes?: unknown; added?: unknown }
/** A plan from a plugin, as a sheet. Everything in it is checked: it comes from code nobody here wrote. */
export function sheetFrom(s: State, space: ID, p: Plan, from: string) {
  const cols = colsOf(s, space), str = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : ''), day = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) ? v : undefined), cards: Record<ID, Partial<Card>> = {}, added: Record<ID, Card> = {}
  const part = (x: any) => { const o: Partial<Card> = {}; if (x?.column && cols.some(c => c.id === x.column)) o.columnId = x.column; for (const k of ['due', 'start'] as const) if (x?.[k] === null) o[k] = null; else if (day(x?.[k])) o[k] = day(x[k]); if (Number.isInteger(x?.priority) && x.priority >= 0 && x.priority <= 4) o.priority = x.priority; if (typeof x?.points === 'number' && x.points >= 0 && x.points < 1000) o.points = x.points; if (str(x?.title, 500).trim()) o.title = str(x.title, 500).trim(); return o }
  for (const x of (Array.isArray(p.changes) ? p.changes : []).slice(0, 300)) { const c = cardById(s, String(x?.id)); if (c?.spaceId === space) { const o = part(x); if (Object.keys(o).length) cards[c.id] = o } }
  for (const [i, x] of (Array.isArray(p.added) ? p.added : []).slice(0, 100).entries()) { const o = part(x), id = uid(), now = Date.now() + i; if (o.title) added[id] = { id, spaceId: space, columnId: cols.find(c => !c.done)?.id ?? null, notes: '', due: null, time: null, labels: [], checklist: [], order: now, createdAt: now, updatedAt: now, doneAt: null, archivedAt: null, ...o, title: o.title } }
  return Object.keys(cards).length + Object.keys(added).length ? { name: str(p.name, 80) || from, data: { cards, added, why: str(p.why, 600), from } } : null
}
function Frame({ t }: { t: Thing }) {
  const s = useAppState(), box = useRef<HTMLIFrameElement>(null), [h, setH] = useState(120), [live, setLive] = useState(false), can = (t.data.can ?? []) as string[], last = useRef(0), space = t.spaceId!
  useEffect(() => { if (live) box.current?.contentWindow?.postMessage({ desk: 'board', board: boardFor(s, space, can, t.data.keep) }, '*') }, [live, s, t.data.keep]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const hear = (e: MessageEvent) => {
      if (e.source !== box.current?.contentWindow || e.data?.desk !== 'plugin') return; const m = e.data
      if (m.do === 'ready') setLive(true); else if (m.do === 'size') setH(Math.min(900, Math.max(40, Number(m.height) || 0)))
      else if (m.do === 'open') { if (cardById(getState(), String(m.card))?.spaceId === space) setUI({ card: String(m.card) }) }
      else if (m.do === 'keep') { if (canEdit(space) && Date.now() - last.current > 400 && JSON.stringify(m.value ?? null).length < 20_000) { last.current = Date.now(); updateThing(t.id, { data: { keep: m.value ?? null } }) } }
      else if (m.do === 'sketch') { if (!canEdit(space) || Date.now() - last.current < 1500) return; last.current = Date.now(); const x = sheetFrom(getState(), space, m.plan ?? {}, t.name); if (!x) return toast('It had nothing to change'); lay(space, addThing('sheet', space, x.name, x.data, getAuth()?.user.id)); setPref('views', { ...getState().prefs.views, [space]: 'board' }); go(`s-${space}`); toast('On tracing paper. Nothing’s changed yet') }
    }
    addEventListener('message', hear); return () => removeEventListener('message', hear)
  }, [t.id, t.name, space])
  // allow-scripts and nothing else: it can't be this page, reach this page, or go anywhere.
  return <iframe ref={box} className="plug" title={t.name} src={apiUrl(`api/plugin/${t.id}`)} sandbox="allow-scripts" referrerPolicy="no-referrer" style={{ height: h }} />
}
export function Plugins({ spaceId }: { spaceId: ID }) {
  useSync(); const s = useAppState(), list = pluginsOn(s, spaceId), [add, setAdd] = useState<{ name: string; code: string; can: string[] } | null>(null), file = useRef<HTMLInputElement>(null), own = roleOf(spaceId) === 'owner', [v, setV] = useState(0)
  const pick = async (f: File) => { const code = await f.text(); if (code.length > 90_000) return toast('That’s too big for a plugin'); const name = /<title>([^<]{1,60})<\/title>/i.exec(code)?.[1].trim() ?? f.name.replace(/\.html?$/i, ''); setAdd({ name, code, can: (/<meta name="desk" content="([^"]*)"/i.exec(code)?.[1] ?? '').split(/[\s,]+/).filter(x => ['people', 'notes'].includes(x)) }) }
  return <section className="sec plugins"><h2>Plugins{list.length > 0 && <span className="c num">{list.length}</span>}{own && <button className="sec-act" onClick={() => file.current?.click()}>Add one</button>}</h2><input ref={file} type="file" accept=".html,text/html" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void pick(f); e.target.value = '' }} />
    {!list.length && !add && <p className="sub">Small tools someone wrote for a board like this. They run sealed off: no network, and they can only suggest, on tracing paper. There are a few in the <b>plugins</b> folder.</p>}
    {add && <div className="how"><p><b>{add.name}</b> will see this space’s card titles, columns, dates and points{add.can.includes('people') ? ', who has what' : ''}{add.can.includes('notes') ? ', and what’s written in the notes' : ''}. It can’t see anything else, send anything anywhere, or change anything by itself.</p><div className="row-c start"><button className="btn primary" onClick={() => { addThing('plugin', spaceId, add.name.slice(0, 60), { code: add.code, can: add.can, keep: null }, getAuth()?.user.id); setAdd(null); feel('success'); setTimeout(() => setV(x => x + 1), 1200) }}>Add it</button><button className="btn ghost" onClick={() => setAdd(null)}>No</button></div></div>}
    {list.map(t => <article key={`${t.id}${v}`} className="conn"><header><b>{t.name}</b><small>Sealed off</small>{own && <span className="soft"><HoldButton onDone={() => { deleteThing(t.id); toast('Plugin removed', undo) }}><Icon n="trash" s={15} /></HoldButton></span>}</header><Frame t={t} /></article>)}
  </section>
}
