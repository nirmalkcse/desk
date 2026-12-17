/*
 * The overview: where things stand, worked out from the work itself, so nobody has to chase or write
 * reports. Goals with their progress, what changed, what's in the way. Every line opens the cards
 * behind it. It never says how fast or how long anyone worked.
 */
import { useMemo, useState } from 'react'
import { formatDue, todayKey } from '../lib/dates'
import { HEALTH, report, type Line, type Report } from '../lib/status'
import { addThing, cardById, cardsOf, deleteThing, thingsOf, undo, updateThing, useAppState } from '../lib/store'
import { getAuth } from '../lib/auth'
import type { Card, ID, State, Thing } from '../lib/types'
import { feel } from '../lib/feel'
import { CardRow } from './cards'
import { HoldButton, Icon, shake } from './bits'
import { Decisions } from './Decisions'
import { Forms } from './Forms'
import { Meets } from './Meets'
import { Plugins } from './Plugins'
import { isBlocked } from './look'
import { toast } from './ui'

export const reportFor = (s: State, cards: Card[], due: string | null) => report(cards, s.events, due, { blocked: c => isBlocked(s, c) })
const Ring = ({ r, size = 44 }: { r: Report; size?: number }) => { const p = r.total ? r.done / r.total : 0; return <svg className={'oring ' + r.health} width={size} height={size} viewBox="0 0 44 44" role="img" aria-label={`${r.done} of ${r.total} done`}><circle cx="22" cy="22" r="18" /><circle cx="22" cy="22" r="18" className="p" strokeDasharray={`${p * 113.1} 113.1`} /><text x="22" y="26" textAnchor="middle">{Math.round(p * 100)}</text></svg> }

export function Lines({ lines }: { lines: Line[] }) {
  const s = useAppState(), [open, setOpen] = useState<string | null>(null)
  return <ul className="olines">{lines.map(l => <li key={l.text} className={l.tone ?? ''}>{l.cards.length ? <button aria-expanded={open === l.text} onClick={() => setOpen(open === l.text ? null : l.text)}>{l.text}</button> : <span>{l.text}</span>}{open === l.text && <div className="ocards">{l.cards.slice(0, 30).map(id => { const c = cardById(s, id); return c && <CardRow key={id} c={c} /> })}</div>}</li>)}</ul>
}
/** The same words, to paste somewhere. */
const plain = (name: string, r: Report) => `${name}: ${HEALTH[r.health]} (${r.done} of ${r.total})\n${r.lines.map(l => `- ${l.text}`).join('\n')}`

function Goal({ g }: { g: Thing }) {
  const s = useAppState(), due = (g.data.due as string | null) ?? null, cards = useMemo(() => cardsOf(s, g.spaceId).filter(c => c.goalId === g.id), [s, g.id, g.spaceId]), r = useMemo(() => reportFor(s, cards, due), [s, cards, due]), [open, setOpen] = useState(false)
  return (
    <article className={'goal ' + r.health}>
      <button className="goal-h" aria-expanded={open} onClick={() => setOpen(!open)}><Ring r={r} /><span className="who"><b>{g.name}</b><small>{due ? formatDue(due) : 'No date'}{r.finish && r.health !== 'done' ? ` · likely ${formatDue(r.finish[0])} to ${formatDue(r.finish[1])}` : ''}</small></span><span className={'health ' + r.health}>{HEALTH[r.health]}</span></button>
      {open ? <div className="goal-b"><input className="input" value={g.name} aria-label="Goal" onChange={e => updateThing(g.id, { name: e.target.value.slice(0, 200) })} /><textarea className="input" rows={2} value={g.data.why ?? ''} placeholder="Why it matters" aria-label="Why it matters" onChange={e => updateThing(g.id, { data: { why: e.target.value.slice(0, 2000) } })} />
        <div className="row-c start"><label className="sub">By <input type="date" value={due ?? ''} aria-label="Date" onChange={e => updateThing(g.id, { data: { due: e.target.value || null } })} /></label><span className="grow" /><HoldButton onDone={() => { deleteThing(g.id); toast('Goal removed. Its cards stay.', undo) }}>Hold to remove</HoldButton></div><Lines lines={r.lines} />{cards.length === 0 && <p className="sub">Open a card and choose this goal, or pick several in the table.</p>}</div> : g.data.why ? <p className="goal-w">{g.data.why}</p> : null}
    </article>
  )
}

export function Overview({ spaceId }: { spaceId: ID }) {
  const s = useAppState(), sp = s.spaces.find(x => x.id === spaceId), goals = thingsOf(s, spaceId, 'goal'), all = cardsOf(s, spaceId), r = useMemo(() => reportFor(s, all, null), [s, all]), [add, setAdd] = useState(false)
  if (!sp) return null
  const copy = async () => { const t = [`${sp.name}, ${formatDue(todayKey())}`, '', plain('Overall', r), ...goals.map(g => '\n' + plain(g.name, reportFor(s, all.filter(c => c.goalId === g.id), g.data.due ?? null)))].join('\n'); try { await navigator.clipboard.writeText(t); feel('success'); toast('Copied') } catch { toast('Couldn’t copy') } }
  return (
    <div className="page over">
      <header className="over-h"><Ring r={r} size={64} /><div><h1>{HEALTH[r.health]}</h1><p className="sub">{r.done} of {r.total} done. This week:</p></div><button className="btn ghost" onClick={() => void copy()}><Icon n="note" s={15} />Copy as text</button></header>
      <Lines lines={r.lines} />
      <section className="sec"><h2>Goals{goals.length > 0 && <span className="c num">{goals.length}</span>}<button className="sec-act" onClick={() => setAdd(!add)}>Add a goal</button></h2>
        {add && <form className="org-bar" onSubmit={e => { e.preventDefault(); const i = e.currentTarget.elements[0] as HTMLInputElement, d = e.currentTarget.elements[1] as HTMLInputElement; if (!i.value.trim()) return shake(i); addThing('goal', spaceId, i.value.trim(), { due: d.value || null, why: '' }, getAuth()?.user.id); feel('success'); setAdd(false); toast('Goal added', undo) }}><input className="input" autoFocus placeholder="What are you trying to reach?" aria-label="Goal" maxLength={200} /><input className="input gdate" type="date" aria-label="By when" /><button className="btn primary">Add</button></form>}
        {goals.map(g => <Goal key={g.id} g={g} />)}{!goals.length && !add && <p className="sub">A goal gathers cards from across the board and tells you how it’s going.</p>}</section>
      <Meets spaceId={spaceId} />
      <Decisions spaceId={spaceId} />
      <Forms spaceId={spaceId} />
      {sp.shared && <Plugins spaceId={spaceId} />}
    </div>
  )
}
