import { useMemo, useRef, useState } from 'react'
import { useGlide } from './glide'
import { Windowed } from './Windowed'
import type { Card, ID } from '../lib/types'
import { cardById, cardsOf, colsOf, cardsIn, updateCard, useAppState, addCard } from '../lib/store'
import { addDays, dateOf, formatDue, formatTime, keyOf, todayKey, MONTHS } from '../lib/dates'
import { Check, lab, shake } from './bits'
import { finish } from './cards'
import { PRIORITY } from './agile'
import { setUI } from './ui'

type Key = 'title' | 'col' | 'due' | 'priority' | 'points'

export function TableView({ spaceId }: { spaceId: ID }) {
  const s = useAppState()
  const team = s.spaces.find(x => x.id === spaceId)?.mode === 'team'
  const cols = colsOf(s, spaceId)
  const [sort, setSort] = useState<{ k: Key; dir: 1 | -1 }>({ k: 'col', dir: 1 })
  const box = useRef<HTMLTableElement>(null)
  useGlide(box, id => !!cardById(s, id)?.doneAt)
  const { rows, keys } = useMemo(() => {
  const rows = cols.flatMap((col, ci) => cardsIn(s, col.id).map((c, i) => ({ c, col: col.name, ci, i })))
  const val = (r: typeof rows[number]): string | number => {
    switch (sort.k) {
      case 'title': return r.c.title.toLowerCase()
      case 'col': return r.ci * 1e6 + r.i
      case 'due': return r.c.due ? r.c.due + (r.c.time ?? '') : '9999'
      case 'priority': return -(r.c.priority ?? 0)
      case 'points': return -(r.c.points ?? -1)
    }
  }
  const by = new Map(rows.map(r => [r, val(r)]))
  if (sort.k !== 'col' || sort.dir < 0) rows.sort((a, b) => { const x = by.get(a)!, y = by.get(b)!; return (x < y ? -1 : x > y ? 1 : 0) * sort.dir })
  return { rows: new Map(rows.map(r => [r.c.id, r])), keys: rows.map(r => r.c.id) }
  }, [s.cards, s.columns, spaceId, sort]) // eslint-disable-line react-hooks/exhaustive-deps
  const th = (k: Key, label: string) => (
    <th aria-sort={sort.k === k ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button onClick={() => setSort({ k, dir: sort.k === k ? (-sort.dir as 1 | -1) : 1 })}>{label}{sort.k === k ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}</button>
    </th>
  )
  return (
    <div className="page wide">
      <div className="scroll">
        <table className={'tv glides' + (keys.length > 80 ? ' long' : '')} ref={box}>
          <thead><tr><th style={{ width: 40 }}><span className="sr">Done</span></th>{th('title', 'Card')}{th('col', 'Column')}{th('due', 'Due')}{team && th('priority', 'Priority')}{team && th('points', 'Points')}<th>Labels</th></tr></thead>
          <tbody>
            <Windowed keys={keys} guess={41} as="tr" span={team ? 7 : 5} row={id => { const { c, col } = rows.get(id)!; return (
              <tr key={c.id} data-card-id={c.id} className={c.doneAt ? 'done' : ''} onClick={() => setUI({ card: c.id })}>
                <td><Check on={!!c.doneAt} onToggle={() => finish(c)} label={c.doneAt ? 'Mark as not done' : 'Mark as done'} /></td>
                <td className="t">{c.title || 'Untitled'}</td>
                <td>{col}</td>
                <td className="num">{c.due ? `${formatDue(c.due)}${c.time ? ' · ' + formatTime(c.time) : ''}` : ''}</td>
                {team && <td>{c.priority ? PRIORITY[c.priority] : ''}</td>}
                {team && <td className="num">{c.points ?? ''}</td>}
                <td><span className="ldots">{c.labels.map(l => <i key={l} style={{ background: lab(l) }} />)}</span></td>
              </tr>
            ) }} />
          </tbody>
        </table>
      </div>
      {!keys.length && <div className="calm"><p>No cards yet.</p></div>}
    </div>
  )
}

/** Month calendar of due dates. Drag a card to another day to reschedule. */
export function CalendarView({ spaceId }: { spaceId: ID }) {
  const s = useAppState()
  const today = todayKey()
  const [month, setMonth] = useState(() => today.slice(0, 7))
  const [adding, setAdding] = useState<string | null>(null)
  const first = dateOf(month + '-01')
  const start = addDays(month + '-01', -((first.getDay() + 6) % 7)) // weeks start Monday
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i))
  const all = cardsOf(s, spaceId)
  const byDay = useMemo(() => { const m = new Map<string, Card[]>(); for (const c of all) if (c.due) { const l = m.get(c.due); if (l) l.push(c); else m.set(c.due, [c]) } return m }, [all])
  const shift = (n: number) => { const d = dateOf(month + '-01'); d.setMonth(d.getMonth() + n); setMonth(keyOf(d).slice(0, 7)) }
  const undated = useMemo(() => all.reduce((n, c) => n + (!c.due && !c.doneAt ? 1 : 0), 0), [all])
  return (
    <div className="page wide">
      <div className="cal-h">
        <h2>{MONTHS[first.getMonth()]} {first.getFullYear()}</h2>
        <button className="icon" aria-label="Previous month" onClick={() => shift(-1)}>‹</button>
        <button className="btn ghost" onClick={() => setMonth(today.slice(0, 7))}>Today</button>
        <button className="icon" aria-label="Next month" onClick={() => shift(1)}>›</button>
        <span className="sub" style={{ margin: '0 0 0 auto' }}>{undated ? `${undated} open cards have no date` : ''}</span>
      </div>
      <div className="cal" role="grid">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => <div key={d} className="cal-d" role="columnheader">{d}</div>)}
        {days.map(d => {
          const list = byDay.get(d) ?? []
          return (
            <div key={d} role="gridcell" className={'cal-c' + (d.slice(0, 7) !== month ? ' out' : '') + (d === today ? ' today' : '')}
              onDragOver={e => { e.preventDefault(); e.currentTarget.classList.add('over') }}
              onDragLeave={e => e.currentTarget.classList.remove('over')}
              onDrop={e => { e.preventDefault(); e.currentTarget.classList.remove('over'); const id = e.dataTransfer.getData('text/card'); if (id) updateCard(id, { due: d }) }}
              onDoubleClick={() => setAdding(d)}>
              <span className="n num">{dateOf(d).getDate()}</span>
              {list.slice(0, 3).map(c => (
                <button key={c.id} data-card-id={c.id} draggable className={'cal-card' + (c.doneAt ? ' done' : '')} style={{ borderLeftColor: c.labels.length ? lab(c.labels[0]) : 'var(--lake)' }}
                  onDragStart={e => e.dataTransfer.setData('text/card', c.id)} onClick={() => setUI({ card: c.id })}>{c.time ? formatTime(c.time) + ' ' : ''}{c.title}</button>
              ))}
              {list.length > 3 && <span className="more">+{list.length - 3} more</span>}
              {adding === d && (
                <form onSubmit={e => { e.preventDefault(); const inp = e.currentTarget.elements[0] as HTMLInputElement; if (!inp.value.trim()) return shake(inp); addCard({ title: inp.value, spaceId, due: d }); setAdding(null) }}>
                  <input className="cal-in" autoFocus placeholder="New card" aria-label="New card on this day" onBlur={() => setAdding(null)} onKeyDown={e => { if (e.key === 'Escape') setAdding(null) }} />
                </form>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
