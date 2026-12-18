/*
 * Time, left to right. Each card is a bar from its start to its date; drag it to move it, or an end to
 * stretch it. Lines show what has to finish first. Cards with no dates wait below, ready to be placed.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as Pe } from 'react'
import { addDays, dateOf, daysBetween, formatDue, MONTHS, todayKey } from '../lib/dates'
import { grouped } from '../lib/query'
import { cardById, cardsOf, thingById, undo, updateCard } from '../lib/store'
import { onSheet, sheetOn, Trace, useSeen } from './trace'
import { membersOf, useSync } from '../lib/sync'
import type { Card, ID } from '../lib/types'
import { feel } from '../lib/feel'
import { lab } from './bits'
import { isBlocked, useLook, useShown } from './look'
import { setUI, toast } from './ui'
import { Empty } from './States'

const ROW = 36, HEAD = 30, ZOOM: [string, number][] = [['Weeks', 26], ['Months', 9], ['Quarters', 3.6]]
type Drag = { id: ID; how: 'move' | 'start' | 'end'; x: number; by: number }
const span = (c: Card): [string, string] | null => (c.due ? [c.start && c.start <= c.due ? c.start : c.due, c.due] : c.start ? [c.start, c.start] : null)

export function Timeline({ spaceId }: { spaceId: ID }) { return <Trace space={spaceId}><TimelineIn spaceId={spaceId} /></Trace> }
/** For real, or on the sheet that's lying here. */
const change = (id: ID, p: { due?: string | null; start?: string | null }) => onSheet(id, p) || (updateCard(id, p), false)
function TimelineIn({ spaceId }: { spaceId: ID }) {
  useSync(); const s = useSeen(), changed = sheetOn(spaceId)?.data.cards as Record<ID, unknown> | undefined, shown = useShown(s, spaceId), look = useLook(spaceId), [zoom, setZoom] = useState(0), px = ZOOM[zoom][1], today = todayKey(), box = useRef<HTMLDivElement>(null), [drag, setDrag] = useState<Drag | null>(null), moved = useRef(false)
  const sp = s.spaces.find(x => x.id === spaceId), team = sp?.mode === 'team'
  const { rows, loose, from, days, at } = useMemo(() => {
    const all = cardsOf(s, spaceId).filter(shown), dated = all.filter(c => span(c)).sort((a, b) => (span(a)![0] + span(a)![1] < span(b)![0] + span(b)![1] ? -1 : 1)), loose = all.filter(c => !span(c) && !c.doneAt)
    const by = look.group ?? (all.some(c => c.goalId) ? 'goal' : ''), names = { who: (id: ID) => membersOf(spaceId).find(m => m.id === id)?.name, goal: (id: ID) => thingById(s, id)?.name, fields: sp?.fields ?? [] }
    const groups = by ? grouped(dated, by, names) : [{ id: '', name: '', cards: dated }]
    const rows: ({ head: string; n: number } | Card)[] = groups.flatMap(g => [...(g.name ? [{ head: g.name, n: g.cards.length }] : []), ...g.cards])
    const lo = dated.reduce((m, c) => (span(c)![0] < m ? span(c)![0] : m), today), hi = dated.reduce((m, c) => (span(c)![1] > m ? span(c)![1] : m), today), from = addDays(lo, -14)
    return { rows, loose, from, days: Math.max(daysBetween(from, hi) + 45, 120), at: new Map(rows.map((r, i) => ['id' in r ? r.id : '', i])) }
  }, [s, spaceId, shown, look.group, sp?.fields, today])
  const X = (k: string) => daysBetween(from, k) * px
  useLayoutEffect(() => { const el = box.current; if (el) el.scrollLeft = X(today) - el.clientWidth * 0.3 }, [zoom, spaceId]) // eslint-disable-line react-hooks/exhaustive-deps
  // Only the rows you can see.
  const [win, setWin] = useState<[number, number]>([0, 60])
  useEffect(() => { const page = box.current?.closest<HTMLElement>('.content'); if (!page) return; const on = () => { const y = page.getBoundingClientRect().top - box.current!.getBoundingClientRect().top - HEAD; setWin(w => { const a = Math.max(0, Math.floor(y / ROW) - 12), b = Math.ceil((y + page.clientHeight) / ROW) + 12; return w[0] === a && w[1] === b ? w : [a, b] }) }; on(); page.addEventListener('scroll', on, { passive: true }); return () => page.removeEventListener('scroll', on) }, [rows.length])

  const shift = (c: Card, d: Drag): [string, string] => { const [a, b] = span(c)!, n = d.by; return d.how === 'move' ? [addDays(a, n), addDays(b, n)] : d.how === 'start' ? [addDays(a, n) > b ? b : addDays(a, n), b] : [a, addDays(b, n) < a ? a : addDays(b, n)] }
  const down = (e: Pe, c: Card, how: Drag['how']) => { if (e.button) return; e.preventDefault(); e.stopPropagation(); (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); moved.current = false; setDrag({ id: c.id, how, x: e.clientX, by: 0 }) }
  const move = (e: Pe) => { if (!drag) return; const by = Math.round((e.clientX - drag.x) / px); if (Math.abs(e.clientX - drag.x) > 4) moved.current = true; if (by !== drag.by) { setDrag({ ...drag, by }); feel('tap') } }
  const up = (c: Card) => { if (!drag) return; if (drag.by) { const [a, b] = shift(c, drag); const traced = change(c.id, { due: b, start: a === b && !c.start ? null : a }); feel('drop'); if (!traced) toast(`${c.title || 'Untitled'} · ${a === b ? formatDue(b) : `${formatDue(a)} to ${formatDue(b)}`}`, undo) } else if (!moved.current) setUI({ card: c.id }); setDrag(null) }

  const marks = useMemo(() => { const out: { x: number; label: string; big: boolean }[] = []; for (let i = 0; i < days; i++) { const k = addDays(from, i), d = dateOf(k); if (d.getDate() === 1) out.push({ x: i * px, label: MONTHS[d.getMonth()].slice(0, px < 5 ? 1 : undefined) + (d.getMonth() ? '' : ` ${d.getFullYear()}`), big: true }); else if (px > 15 && d.getDay() === 1) out.push({ x: i * px, label: String(d.getDate()), big: false }) } return out }, [from, days, px])
  const seen = rows.slice(win[0], win[1]), colour = (c: Card) => (c.labels.length ? lab(c.labels[0]) : sp ? lab(sp.color) : 'var(--lake)')
  const wires = seen.flatMap(r => ('id' in r && r.blockedBy ? r.blockedBy.flatMap(b => { const f = cardById(s, b), i = at.get(b), j = at.get(r.id)!; if (!f || i === undefined || !span(f)) return []; const x1 = X(span(f)![1]) + px, y1 = HEAD + i * ROW + ROW / 2, x2 = X((drag?.id === r.id ? shift(r, drag) : span(r)!)[0]), y2 = HEAD + j * ROW + ROW / 2, late = !f.doneAt && x2 < x1 - 1; return [{ k: b + r.id, late, d: x2 - x1 > 20 ? `M${x1} ${y1}h8v${y2 - y1}h${x2 - x1 - 8}` : `M${x1} ${y1}h8v${y2 > y1 ? ROW / 2 : -ROW / 2}H${x2 - 10}V${y2}h10` }] }) : []))
  if (!rows.length && !loose.length) return <div className="page"><Empty draw={{ icon: 'sliders' }} says="Give cards a start and a due date, and they line up here as bars you can drag." /></div>
  return (
    <div className="page wide tlp">
      <div className="tl-top"><div className="seg" role="radiogroup" aria-label="Zoom">{ZOOM.map(([l], i) => <button key={l} role="radio" aria-checked={zoom === i} className={zoom === i ? 'on' : ''} onClick={() => setZoom(i)}>{l}</button>)}</div><button className="btn ghost" onClick={() => box.current?.scrollTo({ left: X(today) - box.current.clientWidth * 0.3, behavior: 'smooth' })}>Today</button></div>
      <div className="tl" ref={box}>
        <div className="tl-in" style={{ width: days * px, height: HEAD + rows.length * ROW + 12 }} onPointerMove={move}>
          {marks.map(m => <i key={m.x} className={'tl-m' + (m.big ? ' big' : '')} style={{ left: m.x }}><span>{m.label}</span></i>)}
          <i role="img" className="tl-now" style={{ left: X(today) + px / 2 }} aria-label="Today" />
          <svg className="tl-w" width={days * px} height={HEAD + rows.length * ROW + 12} aria-hidden="true">{wires.map(w => <path key={w.k} d={w.d} className={w.late ? 'late' : ''} />)}</svg>
          {seen.map((r, k) => { const i = win[0] + k, y = HEAD + i * ROW
            if (!('id' in r)) return <div key={'h' + r.head} className="tl-h" style={{ top: y }}><span>{r.head}<small className="num">{r.n}</small></span></div>
            const [a, b] = drag?.id === r.id ? shift(r, drag) : span(r)!, x = X(a), w = Math.max(px, X(b) - x + px), tiny = w < 120
            return <div key={r.id} data-card-id={r.id} className={'tl-b' + (r.doneAt ? ' done' : '') + (drag?.id === r.id ? ' drag' : '') + (isBlocked(s, r) ? ' wait' : '') + (changed?.[r.id] ? ' moved' : '') + (!r.doneAt && r.due && r.due < today ? ' late' : '')} style={{ top: y + 4, left: x, width: w, '--c': colour(r) } as React.CSSProperties} role="group" aria-roledescription="card" tabIndex={0} aria-label={`${r.title}, ${formatDue(a)} to ${formatDue(b)}`}
              onPointerDown={e => down(e, r, 'move')} onPointerUp={() => up(r)} onPointerCancel={() => setDrag(null)}
              onKeyDown={e => { const n = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (e.key === 'Enter') setUI({ card: r.id }); if (n) { e.preventDefault(); change(r.id, e.shiftKey ? { due: addDays(b, n) < a ? a : addDays(b, n), start: r.start ?? a } : { due: addDays(b, n), start: r.start ? addDays(a, n) : null }) } }}>
              <i className="tl-e l" onPointerDown={e => down(e, r, 'start')} /><span className={tiny ? 'out' : ''}>{r.title || 'Untitled'}</span><i className="tl-e r" onPointerDown={e => down(e, r, 'end')} />
            </div> })}
        </div>
      </div>
      {loose.length > 0 && <section className="sec"><h2>Not placed yet<span className="c num">{loose.length}</span></h2><div className="tl-loose">{loose.slice(0, 40).map(c => <button key={c.id} data-card-id={c.id} className="pickchip" title="Put it on this week" onClick={() => { change(c.id, { start: today, due: addDays(today, team && c.points ? Math.max(1, c.points) : 2) }); feel('stick'); toast('Placed from today', undo) }}>{c.title || 'Untitled'}</button>)}{loose.length > 40 && <span className="sub">{loose.length - 40} more</span>}</div></section>}
    </div>
  )
}
