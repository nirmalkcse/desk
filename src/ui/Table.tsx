/*
 * The table: every card as a row, every field as a column, changed right where it is. Tick the boxes on
 * the left (shift for a run of them) and a bar appears to change many at once, in one step you can undo.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { grouped, isEmpty, sorted } from '../lib/query'
import { addDays, formatDue, formatTime, todayKey } from '../lib/dates'
import { archiveMany, cardById, cardsIn, colsOf, moveCard, moveMany, thingById, thingsOf, undo, updateCard, updateMany, useAppState } from '../lib/store'
import { canEdit, membersOf, useSync } from '../lib/sync'
import type { Card, ID } from '../lib/types'
import { feel } from '../lib/feel'
import { PRIORITY } from './agile'
import { Check, Icon, lab } from './bits'
import { finish } from './cards'
import { FieldInput, key } from './Fields'
import { useGlide } from './glide'
import { setLook, useLook, useShown } from './look'
import { setUI, toast } from './ui'
import { Menu } from './ViewBar'
import { Windowed } from './Windowed'
import { Empty } from './States'

export function TableView({ spaceId }: { spaceId: ID }) {
  useSync(); const s = useAppState(), sp = s.spaces.find(x => x.id === spaceId), team = sp?.mode === 'team', fields = sp?.fields ?? [], people = membersOf(spaceId), goals = thingsOf(s, spaceId, 'goal'), cols = colsOf(s, spaceId)
  const shown = useShown(s, spaceId), look = useLook(spaceId), [picked, setPicked] = useState<Set<ID>>(new Set()), last = useRef<ID | null>(null), box = useRef<HTMLTableElement>(null), can = !sp?.shared || canEdit(spaceId)
  useGlide(box, id => !!cardById(s, id)?.doneAt)
  const { keys, heads } = useMemo(() => {
    const all = cols.flatMap(c => cardsIn(s, c.id)).filter(shown), heads = new Map<string, { name: string; n: number }>()
    if (!look.group) return { keys: sorted(all, look.sort).map(c => c.id), heads }
    const g = grouped(all, look.group, { who: id => people.find(m => m.id === id)?.name, goal: id => thingById(s, id)?.name, fields })
    return { keys: g.flatMap(x => { heads.set('#' + x.id, { name: x.name, n: x.cards.length }); return ['#' + x.id, ...sorted(x.cards, look.sort).map(c => c.id)] }), heads }
  }, [s, shown, look.group, look.sort, spaceId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!picked.size) return; const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as HTMLElement).closest('input,select')) setPicked(new Set()) }; addEventListener('keydown', esc); return () => removeEventListener('keydown', esc) }, [picked.size])
  const ids = [...picked].filter(id => cardById(s, id)), colOf = new Map(cols.map(c => [c.id, c]))
  const pick = (id: ID, e: { shiftKey: boolean }) => { const n = new Set(picked), on = !n.has(id); if (e.shiftKey && last.current) { const a = keys.indexOf(last.current), b = keys.indexOf(id); for (const k of keys.slice(Math.min(a, b), Math.max(a, b) + 1)) if (!k.startsWith('#')) on ? n.add(k) : n.delete(k) } else on ? n.add(id) : n.delete(id); last.current = id; setPicked(n); feel('tap') }
  const th = (by: string, label: string, w?: number) => { const on = (look.sort?.by ?? '') === by; return <th key={by} style={w ? { width: w } : undefined} aria-sort={on ? (look.sort!.dir === 1 ? 'ascending' : 'descending') : 'none'}><button onClick={() => setLook(spaceId, { sort: on ? (look.sort!.dir === 1 ? { by, dir: -1 } : undefined) : { by, dir: 1 } })}>{label}{on ? (look.sort!.dir === 1 ? ' ↑' : ' ↓') : ''}</button></th> }
  const all = keys.filter(k => !k.startsWith('#')), span = 5 + (people.length ? 1 : 0) + (team ? 2 : 0) + fields.length, stop = (e: { stopPropagation: () => void }) => e.stopPropagation()
  const many = (p: Parameters<typeof updateMany>[1], said: string) => { updateMany(ids, p); feel('success'); toast(`${ids.length} ${said}`, undo) }
  const row = (id: ID): ReactNode => {
    const h = heads.get(id); if (h) return <tr className="tgroup"><td colSpan={span}>{h.name}<small className="num">{h.n}</small></td></tr>
    const c = cardById(s, id) as Card, late = c.due && !c.doneAt && c.due < todayKey()
    return (
      <tr data-card-id={c.id} className={(c.doneAt ? 'done' : '') + (picked.has(c.id) ? ' picked' : '')} onClick={() => setUI({ card: c.id })}>
        <td className="tpick" onClick={stop}>{can && <input type="checkbox" aria-label={`Select ${c.title}`} checked={picked.has(c.id)} onChange={() => {}} onClick={e => pick(c.id, e)} />}<Check on={!!c.doneAt} onToggle={() => finish(c)} label={c.doneAt ? 'Mark as not done' : 'Mark as done'} /></td>
        <td className="t">{c.title || 'Untitled'}</td>
        <td onClick={stop}><select className="cell" aria-label="Column" disabled={!can} value={c.columnId ?? ''} onChange={e => { moveCard(c.id, e.target.value, 0); feel('tap') }}>{cols.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></td>
        {people.length > 0 && <td onClick={stop}><select className="cell" aria-label="Who" disabled={!can} value={c.assignee ?? ''} onChange={e => updateCard(c.id, { assignee: e.target.value || null })}><option value=""></option>{people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></td>}
        <td onClick={stop} className={'tdate' + (late ? ' late' : '')}><span>{c.due ? `${formatDue(c.due)}${c.time ? ' · ' + formatTime(c.time) : ''}` : ''}</span>{can && <input type="date" aria-label="Date" value={c.due ?? ''} onChange={e => updateCard(c.id, { due: e.target.value || null })} />}</td>
        {team && <td onClick={stop}><select className="cell" aria-label="Priority" disabled={!can} value={c.priority ?? 0} onChange={e => updateCard(c.id, { priority: Number(e.target.value) })}>{PRIORITY.map((p, i) => <option key={p} value={i}>{i ? p : ''}</option>)}</select></td>}
        {team && <td className="num" onClick={stop}><input className="cell" key={c.points} type="number" min="0" max="99" aria-label="Points" disabled={!can} defaultValue={c.points ?? ''} onBlur={e => { const v = e.target.value === '' ? null : Number(e.target.value); if (v !== (c.points ?? null)) updateCard(c.id, { points: v }) }} /></td>}
        {fields.map(f => <td key={f.id} onClick={stop}><FieldInput f={f} c={c} bare /></td>)}
        <td><span className="ldots">{c.labels.map(l => <i key={l} style={{ background: lab(l) }} />)}</span></td>
      </tr>)
  }
  return (
    <div className={'page wide' + (fields.length + (team ? 2 : 0) > 3 ? ' wider' : '')}>
      <div className="scroll">
        <table className={'tv glides' + (keys.length > 80 ? ' long' : '')} ref={box}>
          <thead><tr><th style={{ width: can ? 72 : 44 }}>{can && <input type="checkbox" aria-label="Select all" checked={all.length > 0 && ids.length === all.length} onChange={e => setPicked(new Set(e.target.checked ? all : []))} />}<span className="sr">Done</span></th>{th('title', 'Card')}<th style={{ width: 130 }}>Column</th>{people.length > 0 && <th style={{ width: 130 }}>Who</th>}{th('due', 'Due', 120)}{team && th('priority', 'Priority', 96)}{team && th('points', 'Points', 74)}{fields.map(f => th(key(f), f.name, 130))}<th style={{ width: 70 }}>Labels</th></tr></thead>
          <tbody><Windowed keys={keys} guess={43} as="tr" span={span} row={row} /></tbody>
        </table>
      </div>
      {!keys.length && (isEmpty(look.filter)
        ? <Empty draw={{ icon: 'keys' }} says="No cards here yet." action={{ label: 'Add a card', run: () => dispatchEvent(new Event('desk:quickadd')) }} />
        : <Empty draw={{ icon: 'search' }} says="Nothing matches these filters." action={{ label: 'Clear filters', run: () => setLook(spaceId, { filter: {} }) }} />)}
      {ids.length > 0 && <div className="bulk" role="toolbar" aria-label={`${ids.length} selected`}>
        <b className="num">{ids.length}</b>
        <Menu name="Move" label="Move">{close => <div className="pick list">{cols.map(c => <button key={c.id} onClick={() => { moveMany(ids, c.id); feel('success'); toast(`${ids.length} moved to ${colOf.get(c.id)!.name}`, undo); close() }}>{c.name}</button>)}</div>}</Menu>
        {people.length > 0 && <Menu name="Who" label="Who">{close => <div className="pick list">{[{ id: '', name: 'Nobody' }, ...people].slice(0, 40).map(p => <button key={p.id} onClick={() => { many({ assignee: p.id || null }, p.id ? `for ${p.name}` : 'unassigned'); close() }}>{p.name}</button>)}</div>}</Menu>}
        <Menu name="When" label="When">{close => <div className="pick list">{[[todayKey(), 'Today'], [addDays(todayKey(), 1), 'Tomorrow'], [addDays(todayKey(), 7), 'In a week'], ['', 'No date']].map(([d, l]) => <button key={l} onClick={() => { many({ due: d || null }, d ? `due ${formatDue(d).toLowerCase()}` : 'without a date'); close() }}>{l}</button>)}<input type="date" className="input" aria-label="A day" onChange={e => { if (e.target.value) { many({ due: e.target.value }, `due ${formatDue(e.target.value)}`); close() } }} /></div>}</Menu>
        <Menu name="Priority" label="Priority">{close => <div className="pick list">{PRIORITY.map((p, i) => <button key={p} onClick={() => { many({ priority: i }, `set to ${p.toLowerCase()}`); close() }}>{p}</button>)}</div>}</Menu>
        {goals.length > 0 && <Menu name="Goal" label="Goal">{close => <div className="pick list">{[...goals, null].map(g => <button key={g?.id ?? ''} onClick={() => { many({ goalId: g?.id ?? null }, g ? `for “${g.name}”` : 'without a goal'); close() }}>{g?.name ?? 'None'}</button>)}</div>}</Menu>}
        <button className="vb" onClick={() => { archiveMany(ids); setPicked(new Set()); feel('drop'); toast(`${ids.length} in the drawer`, undo) }}>Archive</button>
        <button className="icon" aria-label="Clear selection" onClick={() => setPicked(new Set())}><Icon n="x" s={15} /></button>
      </div>}
    </div>
  )
}
