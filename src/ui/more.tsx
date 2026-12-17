import { useMemo, useState } from 'react'
import { useShown } from './look'
import type { Card, ID } from '../lib/types'
import { cardsOf, updateCard, useAppState, addCard } from '../lib/store'
import { addDays, dateOf, formatTime, keyOf, todayKey, MONTHS } from '../lib/dates'
import { lab, shake } from './bits'
import { setUI } from './ui'

/** Month calendar of due dates. Drag a card to another day to reschedule. */
export function CalendarView({ spaceId }: { spaceId: ID }) {
  const s = useAppState()
  const today = todayKey()
  const [month, setMonth] = useState(() => today.slice(0, 7))
  const [adding, setAdding] = useState<string | null>(null)
  const first = dateOf(month + '-01')
  const start = addDays(month + '-01', -((first.getDay() + 6) % 7)) // weeks start Monday
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i))
  const shown = useShown(s, spaceId), every = cardsOf(s, spaceId), all = useMemo(() => every.filter(shown), [every, shown])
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
