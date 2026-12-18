import { useMemo, useState } from 'react'
import type { Card, ID, Sprint } from '../lib/types'
import { activeSprint, addSprint, cardsIn, colsOf, completeSprint, sprintsOf, startSprint, undo, updateCard, updateSprint, useAppState } from '../lib/store'
import { burndown, cycleTimes, flow, percentile, sprintStats } from '../lib/agile'
import { daysBetween, formatDay, todayKey } from '../lib/dates'
import { CardRow } from './cards'
import { Icon } from './bits'
import { ChartCard, LineChart, StackedArea } from './charts'
import { setUI, toast } from './ui'
import { Empty } from './States'

export const POINTS = [1, 2, 3, 5, 8, 13]
export const PRIORITY = ['None', 'Low', 'Medium', 'High', 'Urgent']

function Progress({ done, total }: { done: number; total: number }) {
  return <div className="progress" style={{ margin: 0, flex: 1, minWidth: 80 }}><i style={{ transform: `scaleX(${total ? done / total : 0})` }} /></div>
}

/** Thin header above the board while a sprint runs. */
export function SprintBar({ spaceId, showAll, setShowAll }: { spaceId: ID; showAll: boolean; setShowAll: (v: boolean) => void }) {
  const s = useAppState()
  const sp = activeSprint(s, spaceId)
  if (!sp) return null
  const st = sprintStats(s, sp)
  return (
    <div className="sprintbar">
      <b className="eyebrow">{sp.name}</b>
      {sp.goal && <span className="goal-t">{sp.goal}</span>}
      <span className="num">{st.done}/{st.total} {st.unit}</span>
      <Progress done={st.done} total={st.total} />
      <span className="num">{st.daysLeft === 0 ? 'Ends today' : `${st.daysLeft} ${st.daysLeft === 1 ? 'day' : 'days'} left`}</span>
      <button className="btn ghost" aria-pressed={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? 'Sprint only' : 'All cards'}</button>
    </div>
  )
}

function SprintRow({ c, sprints }: { c: Card; sprints: Sprint[] }) {
  return (
    <div className="brow">
      <div style={{ flex: 1, minWidth: 0 }}><CardRow c={c} /></div>
      <select aria-label="Points" value={c.points ?? ''} onChange={e => updateCard(c.id, { points: e.target.value ? Number(e.target.value) : null })}>
        <option value="">–</option>{POINTS.map(p => <option key={p} value={p}>{p} pt</option>)}
      </select>
      <select aria-label="Move to sprint" value={c.sprintId ?? ''} onChange={e => updateCard(c.id, { sprintId: e.target.value || null })}>
        <option value="">Backlog</option>{sprints.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
    </div>
  )
}

function CompleteDialog({ sp, onClose }: { sp: Sprint; onClose: () => void }) {
  const s = useAppState()
  const st = sprintStats(s, sp)
  const open = st.cards.filter(c => !c.doneAt)
  const next = sprintsOf(s, sp.spaceId).filter(x => x.status === 'planned')
  const [to, setTo] = useState<string>(next[0]?.id ?? '')
  const [retro, setRetro] = useState('')
  return (
    <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="dialog" role="dialog" aria-label={`Complete ${sp.name}`}>
        <h2>Complete {sp.name}</h2>
        <p className="sub" style={{ margin: '0 0 12px' }}>{st.done} of {st.total} {st.unit} finished{open.length ? `, ${open.length} ${open.length === 1 ? 'card' : 'cards'} still open` : '. Everything shipped'}.</p>
        {open.length > 0 && (
          <div className="field"><span>Open cards</span>
            <select aria-label="Move open cards to" value={to} onChange={e => setTo(e.target.value)}>
              <option value="">Back to the backlog</option>{next.map(x => <option key={x.id} value={x.id}>Into {x.name}</option>)}
            </select>
          </div>
        )}
        <h3 style={{ fontSize: 'var(--t-foot)', color: 'var(--muted)', margin: 'var(--sp-4) 0 var(--sp-2)' }}>Retro</h3>
        <textarea className="notes" style={{ minHeight: 110 }} value={retro} onChange={e => setRetro(e.target.value)} placeholder={'Went well…\nTo improve…\nActions…'} aria-label="Retro notes" />
        <div style={{ display: 'flex', gap: 8, marginTop: 14, justifyContent: 'flex-end' }}>
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={() => { completeSprint(sp.id, to || null, retro.trim()); onClose(); toast(`${sp.name} complete`, undo) }}>Complete sprint</button>
        </div>
      </div>
    </div>
  )
}

function SprintSection({ sp, sprints }: { sp: Sprint; sprints: Sprint[] }) {
  const s = useAppState()
  const [closing, setClosing] = useState(false)
  const st = sprintStats(s, sp)
  const anyActive = !!activeSprint(s, sp.spaceId)
  return (
    <section className={'sec sprint ' + sp.status}>
      <div className="sprint-h">
        <input className="sp-name" value={sp.name} aria-label="Sprint name" onChange={e => updateSprint(sp.id, { name: e.target.value })} />
        <span className="badge">{sp.status === 'active' ? 'Active' : 'Planned'}</span>
        <input type="date" aria-label="Start" value={sp.start} onChange={e => e.target.value && updateSprint(sp.id, { start: e.target.value })} />
        <span className="sub" style={{ margin: 0 }}>to</span>
        <input type="date" aria-label="End" value={sp.end} min={sp.start} onChange={e => e.target.value && updateSprint(sp.id, { end: e.target.value })} />
        <span className="num sub" style={{ margin: '0 0 0 auto' }}>{st.cards.length} cards · {st.total} {st.unit}</span>
        {sp.status === 'planned'
          ? <button className="btn primary" disabled={anyActive || !st.cards.length} title={anyActive ? 'Finish the active sprint first' : !st.cards.length ? 'Add cards first' : ''} onClick={() => { startSprint(sp.id); toast(`${sp.name} started`, undo) }}>Start sprint</button>
          : <button className="btn" onClick={() => setClosing(true)}>Complete…</button>}
      </div>
      <input className="sp-goal" value={sp.goal} aria-label="Sprint goal" placeholder="Sprint goal" onChange={e => updateSprint(sp.id, { goal: e.target.value })} />
      {st.cards.map(c => <SprintRow key={c.id} c={c} sprints={sprints} />)}
      {!st.cards.length && <p className="empty-col">Drag from the backlog</p>}
      {closing && <CompleteDialog sp={sp} onClose={() => setClosing(false)} />}
    </section>
  )
}

export function Backlog({ spaceId }: { spaceId: ID }) {
  const s = useAppState()
  const all = sprintsOf(s, spaceId)
  const open = all.filter(x => x.status !== 'closed').sort((a, b) => (a.status === 'active' ? -1 : b.status === 'active' ? 1 : a.start.localeCompare(b.start)))
  const closed = all.filter(x => x.status === 'closed').sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0))
  const openIds = new Set(open.map(x => x.id))
  const backlog = colsOf(s, spaceId).flatMap(col => cardsIn(s, col.id)).filter(c => !c.doneAt && !(c.sprintId && openIds.has(c.sprintId)))
  const pts = backlog.reduce((n, c) => n + (c.points ?? 0), 0)
  return (
    <div className="page wide">
      {open.map(sp => <SprintSection key={sp.id} sp={sp} sprints={open} />)}
      <button className="btn" style={{ marginTop: 18 }} onClick={() => { addSprint(spaceId); toast('Sprint planned', undo) }}><Icon n="plus" s={15} />Plan a sprint</button>
      <section className="sec">
        <h2>Backlog<span className="c num">{backlog.length} cards{pts ? ` · ${pts} pts` : ''}</span></h2>
        {backlog.map(c => <SprintRow key={c.id} c={c} sprints={open} />)}
        {!backlog.length && <Empty draw={{ icon: 'checks' }} says="The backlog is clear. Everything waiting has a sprint." />}
      </section>
      {closed.length > 0 && (
        <section className="sec">
          <h2>Finished sprints</h2>
          {closed.map(sp => (
            <details key={sp.id} className="past">
              <summary><b>{sp.name}</b><span className="num">{sp.completed ?? 0}/{sp.committed ?? 0} pts</span><span>{formatDay(sp.start)} – {formatDay(sp.end)}</span></summary>
              {sp.goal && <p><b>Goal:</b> {sp.goal}</p>}
              <p style={{ whiteSpace: 'pre-wrap' }}>{sp.retro || 'No retro notes.'}</p>
            </details>
          ))}
        </section>
      )}
    </div>
  )
}

export function Insights({ spaceId }: { spaceId: ID }) {
  const s = useAppState()
  const cols = colsOf(s, spaceId)
  const sp = activeSprint(s, spaceId) ?? [...sprintsOf(s, spaceId)].filter(x => x.status === 'closed').sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0))[0]
  const bd = useMemo(() => (sp ? burndown(s, sp) : []), [s, sp])
  const st = sp ? sprintStats(s, sp) : null
  const fl = useMemo(() => flow(s, spaceId, 14), [s, spaceId])
  const ct = useMemo(() => cycleTimes(s, spaceId), [s, spaceId])
  const days = ct.map(x => x.days)
  const med = percentile(days, 0.5), p85 = percentile(days, 0.85)
  const fmtD = (d: number) => (d < 1 ? `${Math.max(1, Math.round(d * 24))} h` : `${Math.round(d * 10) / 10} d`)
  // Done sits at the bottom of the flow chart; colours follow column order, never rank.
  const series = [...cols].reverse().map(c => ({ label: c.name, color: `var(--s${(cols.indexOf(c) % 8) + 1})`, values: fl.map(d => d.counts[c.id] ?? 0) }))
  series.sort((a, b) => Number(b.label === cols.find(c => c.done)?.name) - Number(a.label === cols.find(c => c.done)?.name))
  const late = st && sp?.status === 'active' && bd.length ? (bd.find(p => p.day === todayKey())?.remaining ?? 0) > (bd.find(p => p.day === todayKey())?.ideal ?? 0) : false
  return (
    <div className="page wide insights">
      <div className="stats">
        <div className="stat"><b className="num">{ct.length}</b><span>cards finished, last 30 days</span></div>
        <div className="stat"><b className="num">{ct.length ? fmtD(med) : '–'}</b><span>median cycle time</span></div>
        <div className="stat"><b className="num">{ct.length ? fmtD(p85) : '–'}</b><span>85% finish within</span></div>
        {st && <div className="stat"><b className="num">{st.done}/{st.total}</b><span>{st.unit} done in {sp!.name}</span></div>}
      </div>
      {sp && st ? (
        <ChartCard title={`${sp.name} burndown`} sub={sp.status === 'active' ? (late ? 'Behind the ideal line. Consider trimming scope.' : 'On or ahead of the ideal line.') : 'Finished sprint'}
          legend={[{ label: 'Remaining', color: 'var(--s1)' }, { label: 'Ideal', color: 'var(--muted)', dash: true }]}
          table={<table className="dt"><thead><tr><th>Day</th><th>Remaining</th><th>Ideal</th></tr></thead><tbody>{bd.map(p => <tr key={p.day}><td>{formatDay(p.day)}</td><td className="num">{p.remaining ?? '–'}</td><td className="num">{Math.round(p.ideal * 10) / 10}</td></tr>)}</tbody></table>}>
          <LineChart days={bd.map(p => p.day)} unit={st.unit} lines={[
            { label: 'Ideal', color: 'var(--muted)', dash: true, values: bd.map(p => p.ideal) },
            { label: 'Remaining', color: 'var(--s1)', values: bd.map(p => p.remaining) },
          ]} />
        </ChartCard>
      ) : <div className="panel calm" style={{ padding: 24 }}><p>No sprint running</p></div>}
      <ChartCard title="Flow over the last 14 days" sub="Cards in each column at the end of each day. A widening middle band means work is piling up."
        legend={[...series].reverse().map(x => ({ label: x.label, color: x.color }))}
        table={<table className="dt"><thead><tr><th>Day</th>{cols.map(c => <th key={c.id}>{c.name}</th>)}</tr></thead><tbody>{fl.map(d => <tr key={d.day}><td>{formatDay(d.day)}</td>{cols.map(c => <td key={c.id} className="num">{d.counts[c.id]}</td>)}</tr>)}</tbody></table>}>
        <StackedArea days={fl.map(d => d.day)} series={series} />
      </ChartCard>
      <section className="panel">
        <h3>Recently finished</h3>
        {ct.slice(0, 8).map(x => (
          <div key={x.card.id} className="ct-row" role="button" tabIndex={0} onClick={() => setUI({ card: x.card.id })} onKeyDown={e => { if (e.key === 'Enter') setUI({ card: x.card.id }) }}>
            <span>{x.card.title}</span><span className="num">{fmtD(x.days)}</span>
          </div>
        ))}
        {!ct.length && <p className="empty-col">Nothing finished yet</p>}
      </section>
    </div>
  )
}

export const daysLeft = (sp: Sprint) => daysBetween(todayKey(), sp.end)
