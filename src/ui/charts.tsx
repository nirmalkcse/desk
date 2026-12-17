import { useEffect, useRef, useState, type ReactNode } from 'react'
import { formatDay } from '../lib/dates'

/* Charts follow the dataviz method: one axis, thin marks, legend + direct labels,
   hover crosshair, a table view, and validated categorical slots in fixed order. */

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [w, setW] = useState(600)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w] as const
}

const nice = (max: number) => {
  if (max <= 5) return Math.max(1, Math.ceil(max))
  const p = 10 ** Math.floor(Math.log10(max)), n = max / p
  return (n <= 2 ? 2 : n <= 5 ? 5 : 10) * p
}
/** Whole-number ticks: every step for small ranges, otherwise 0, half, max (nice() keeps half whole). */
const ticksFor = (max: number) => (max <= 5 ? Array.from({ length: max + 1 }, (_, i) => i) : [0, max / 2, max])
const short = (day: string) => formatDay(day).replace(/^\w{3} /, '')

export function ChartCard({ title, sub, legend, table, children }: { title: string; sub?: string; legend?: { label: string; color: string; dash?: boolean }[]; table: ReactNode; children: ReactNode }) {
  const [asTable, setAsTable] = useState(false)
  return (
    <section className="panel chart">
      <div className="chart-h">
        <div><h3>{title}</h3>{sub && <p>{sub}</p>}</div>
        <button className="btn ghost" aria-pressed={asTable} onClick={() => setAsTable(!asTable)}>{asTable ? 'Chart' : 'Table'}</button>
      </div>
      {legend && !asTable && <div className="legend">{legend.map(l => <span key={l.label}><i style={{ background: l.dash ? 'none' : l.color, borderTop: l.dash ? `2px dashed ${l.color}` : undefined }} />{l.label}</span>)}</div>}
      {asTable ? <div className="scroll">{table}</div> : children}
    </section>
  )
}

const H = 220, M = { t: 12, r: 56, b: 26, l: 36 }

export interface Line { label: string; color: string; dash?: boolean; values: (number | null)[] }

export function LineChart({ days, lines, unit }: { days: string[]; lines: Line[]; unit: string }) {
  const [ref, w] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const max = nice(Math.max(1, ...lines.flatMap(l => l.values.filter((v): v is number => v != null))))
  const iw = Math.max(10, w - M.l - M.r), ih = H - M.t - M.b
  const x = (i: number) => M.l + (days.length > 1 ? (i / (days.length - 1)) * iw : iw / 2)
  const y = (v: number) => M.t + ih - (v / max) * ih
  const ticks = ticksFor(max)
  const every = Math.ceil(days.length / Math.max(2, Math.floor(iw / 70)))
  const path = (vs: (number | null)[]) => vs.map((v, i) => (v == null ? '' : `${i && vs[i - 1] != null ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`)).join('')
  const lastIdx = (vs: (number | null)[]) => vs.reduce<number>((k, v, i) => (v != null ? i : k), -1)
  return (
    <div ref={ref} className="plot" onMouseLeave={() => setHover(null)}
      onMouseMove={e => { const r = e.currentTarget.getBoundingClientRect(); const i = Math.round(((e.clientX - r.left - M.l) / iw) * (days.length - 1)); setHover(Math.max(0, Math.min(days.length - 1, i))) }}>
      <svg width={w} height={H} role="img" aria-label={`Line chart of ${lines.map(l => l.label).join(' and ')}`}>
        {ticks.map(t => <g key={t}><line x1={M.l} x2={M.l + iw} y1={y(t)} y2={y(t)} className="grid" /><text x={M.l - 8} y={y(t) + 4} className="tick" textAnchor="end">{Math.round(t)}</text></g>)}
        {days.map((d, i) => (i % every === 0 || i === days.length - 1) && <text key={d} x={x(i)} y={H - 6} className="tick" textAnchor="middle">{short(d)}</text>)}
        {lines.map(l => <path key={l.label} d={path(l.values)} fill="none" stroke={l.color} strokeWidth={2} strokeDasharray={l.dash ? '5 5' : undefined} strokeLinecap="round" strokeLinejoin="round" />)}
        {lines.map(l => { const i = lastIdx(l.values); if (i < 0) return null; const v = l.values[i]!
          return <g key={l.label + 'e'}>{!l.dash && <circle cx={x(i)} cy={y(v)} r={4.5} fill={l.color} stroke="var(--surface)" strokeWidth={2} />}<text x={x(i) + 8} y={y(v) + 4} className="dlabel">{l.label}</text></g> })}
        {hover != null && <line x1={x(hover)} x2={x(hover)} y1={M.t} y2={M.t + ih} className="cross" />}
      </svg>
      {hover != null && (
        <div className="tip" style={{ left: Math.min(x(hover) + 12, w - 170) }}>
          <b>{formatDay(days[hover])}</b>
          {lines.map(l => <span key={l.label}><i style={{ background: l.color }} />{l.label}<em>{l.values[hover] == null ? '—' : `${Math.round(l.values[hover]! * 10) / 10} ${unit}`}</em></span>)}
        </div>
      )}
    </div>
  )
}

export function StackedArea({ days, series }: { days: string[]; series: { label: string; color: string; values: number[] }[] }) {
  const [ref, w] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const totals = days.map((_, i) => series.reduce((n, s) => n + s.values[i], 0))
  const max = nice(Math.max(1, ...totals))
  const iw = Math.max(10, w - M.l - 16), ih = H - M.t - M.b
  const x = (i: number) => M.l + (days.length > 1 ? (i / (days.length - 1)) * iw : 0)
  const y = (v: number) => M.t + ih - (v / max) * ih
  const every = Math.ceil(days.length / Math.max(2, Math.floor(iw / 70)))
  let acc = days.map(() => 0)
  const bands = series.map(s => {
    const lo = acc, hi = acc.map((a, i) => a + s.values[i]); acc = hi
    const d = hi.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join('') + lo.map((_, i) => `L${x(lo.length - 1 - i)},${y(lo[lo.length - 1 - i])}`).join('') + 'Z'
    return { s, d, top: hi.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join('') }
  })
  return (
    <div ref={ref} className="plot" onMouseLeave={() => setHover(null)}
      onMouseMove={e => { const r = e.currentTarget.getBoundingClientRect(); const i = Math.round(((e.clientX - r.left - M.l) / iw) * (days.length - 1)); setHover(Math.max(0, Math.min(days.length - 1, i))) }}>
      <svg width={w} height={H} role="img" aria-label="Stacked area chart of cards per column">
        {ticksFor(max).map(t => <g key={t}><line x1={M.l} x2={M.l + iw} y1={y(t)} y2={y(t)} className="grid" /><text x={M.l - 8} y={y(t) + 4} className="tick" textAnchor="end">{Math.round(t)}</text></g>)}
        {days.map((d, i) => (i % every === 0 || i === days.length - 1) && <text key={d} x={x(i)} y={H - 6} className="tick" textAnchor="middle">{short(d)}</text>)}
        {bands.map(b => <path key={b.s.label} d={b.d} fill={b.s.color} opacity={0.9} />)}
        {bands.map(b => <path key={b.s.label + 't'} d={b.top} fill="none" stroke="var(--surface)" strokeWidth={2} />)}
        {hover != null && <line x1={x(hover)} x2={x(hover)} y1={M.t} y2={M.t + ih} className="cross" />}
      </svg>
      {hover != null && (
        <div className="tip" style={{ left: Math.min(x(hover) + 12, w - 170) }}>
          <b>{formatDay(days[hover])}</b>
          {[...series].reverse().map(s => <span key={s.label}><i style={{ background: s.color }} />{s.label}<em>{s.values[hover]}</em></span>)}
        </div>
      )}
    </div>
  )
}
