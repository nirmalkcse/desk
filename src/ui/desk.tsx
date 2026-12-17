/*
 * The desk: today, laid out like a well-kept desk.
 *   Masthead: the date set like a magazine cover, and the day's arc, a sun that travels from
 *   morning to midnight with today's timed cards placed along it.
 *   Up next: the one card that matters now, with Focus and Done right there.
 *   Later today: index cards, cream stock, pinned square-ish, tilting a touch toward you.
 *   The week: seven quiet columns. The tray: inbox items you can send to today or tomorrow.
 */
import { useMemo, type CSSProperties } from 'react'
import type { Card } from '../lib/types'
import { addDays, dateOf, formatDue, formatTime, keyOf, todayKey, WEEKDAYS } from '../lib/dates'
import { cardsIn, hasSample, loadSample, setDueMany, undo, updateCard, useAppState } from '../lib/store'
import { useAuth } from '../lib/auth'
import { feel } from '../lib/feel'
import { go } from './route'
import { Glyph, PAGE_COLOR } from './Glyph'
import { CardRow, finish } from './cards'
import { Check, Icon, lab } from './bits'
import { setUI, toast } from './ui'
import { Section } from './views'

const greeting = (h: number) => (h >= 1 && h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening')
const mins = (t?: string | null) => (t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : null)

export function Desk() {
  const s = useAppState()
  const now = new Date(), today = todayKey(now)
  const me = useAuth()?.user.id
  const { late, due, inbox, soon, doneToday } = useMemo(() => {
    const live = s.cards.filter(c => !c.archivedAt && !(c.spaceId && s.spaces.find(x => x.id === c.spaceId)?.archivedAt))
    const open = live.filter(c => !c.doneAt)
    const byDue = (a: Card, b: Card) => (a.due! + (a.time ?? '99')).localeCompare(b.due! + (b.time ?? '99'))
    const doneToday = live.filter(c => c.doneAt && keyOf(new Date(c.doneAt)) === today && (c.due === today || !c.spaceId))
    return {
      late: open.filter(c => c.due && c.due < today).sort(byDue),
      due: [...open.filter(c => c.due === today).sort(byDue), ...doneToday.filter(c => c.due === today)],
      inbox: cardsIn(s, null).filter(c => !c.doneAt && !c.due), // undated only: dated ones live in Today or This week
      soon: open.filter(c => c.due && c.due > today && c.due <= addDays(today, 7)).sort(byDue),
      doneToday,
    }
  }, [s, today])
  const mine = me ? s.cards.filter(c => c.assignee === me && !c.doneAt && !c.archivedAt && !(c.due && c.due <= addDays(today, 7))) : []
  const todays = [...late, ...due]
  const next = todays.find(c => !c.doneAt)
  const rest = todays.filter(c => c !== next)
  const left = todays.filter(c => !c.doneAt).length
  const doneN = doneToday.length, total = doneN + left
  const h = now.getHours()
  const nothing = !todays.length && !inbox.length && !soon.length && !mine.length

  return (
    <div className="page desk">
      <header className="mast">
        <div className="mast-date">
          <b className="num">{now.getDate()}</b>
          <span><em>{now.toLocaleDateString(undefined, { weekday: 'long' })}</em><em>{now.toLocaleDateString(undefined, { month: 'long' })}</em></span>
        </div>
        <p className="mast-hello">{greeting(h)}.<span> {left ? `${left} ${left === 1 ? 'thing' : 'things'} today.` : total ? 'Today is done.' : 'A clear day.'}</span>
          {late.length > 0 && <button className="mast-act" onClick={() => { setDueMany(late.map(c => c.id), today); feel('success'); toast(`${late.length} brought to today`, undo) }}>Bring {late.length} overdue to today</button>}
        </p>
        <DayArc cards={due} now={now} done={doneN} total={total} />
      </header>

      {!hasSample(s) && s.spaces.filter(x => !x.archivedAt).length <= 1 && s.cards.length < 12 && (
        <p className="sample-hint"><button className="linkish" onClick={() => { const sp = loadSample(); go(`s-${sp}`); toast('Sample added', undo) }}>Load a sample workspace</button></p>
      )}

      {next && <UpNext c={next} late={late.includes(next)} />}

      {rest.length > 0 && (
        <section className="sec">
          <h2>{next ? 'Later today' : 'Today'}<span className="c num">{rest.length}</span>
            {h >= 16 && rest.some(c => !c.doneAt) && <button className="sec-act" onClick={() => { const ids = rest.filter(c => !c.doneAt).map(c => c.id); setDueMany(ids, addDays(today, 1)); feel('tap'); toast(`${ids.length} moved to tomorrow`, undo) }}>Move to tomorrow</button>}
          </h2>
          <div className="wall">{rest.map((c, i) => <IndexCard key={c.id} c={c} i={i} />)}</div>
        </section>
      )}

      {soon.length > 0 && <Week cards={soon} today={today} />}
      <Section title="Assigned to me" cards={mine} spaces />
      {inbox.length > 0 && <Tray cards={inbox} today={today} />}
      {nothing && <div className="calm"><Glyph kind="desk" color={PAGE_COLOR.desk} size={44} /><p>All clear</p></div>}
    </div>
  )
}

/** The day as an arc from 6 am to midnight: a sun at the current time, today's timed cards as beads. */
function DayArc({ cards, now, done, total }: { cards: Card[]; now: Date; done: number; total: number }) {
  const W = 200, R = 84, cx = W / 2, cy = 96
  const at = (m: number) => { const t = Math.min(1, Math.max(0, (m - 360) / 1080)); const a = Math.PI * (1 - t); return [cx + R * Math.cos(a), cy - R * Math.sin(a)] }
  const nowM = now.getHours() * 60 + now.getMinutes()
  const [sx, sy] = at(nowM)
  const passed = Math.min(1, Math.max(0, (nowM - 360) / 1080))
  const L = Math.PI * R
  return (
    <div className="arc" role="img" aria-label={total ? `${done} of ${total} done today` : 'Nothing due today'}>
      <svg viewBox={`0 0 ${W} 108`} aria-hidden="true">
        <path d={`M${cx - R} ${cy} A${R} ${R} 0 0 1 ${cx + R} ${cy}`} className="arc-track" />
        <path d={`M${cx - R} ${cy} A${R} ${R} 0 0 1 ${cx + R} ${cy}`} className="arc-past" style={{ strokeDasharray: L, strokeDashoffset: L * (1 - passed) }} />
        {cards.filter(c => c.time).map(c => { const [x, y] = at(mins(c.time)!); return <circle key={c.id} cx={x} cy={y} r="3.4" className={'arc-bead' + (c.doneAt ? ' done' : '')} /> })}
        <circle cx={sx} cy={sy} r="6.5" className="arc-sun" />
        <path d={`M${cx - R - 10} ${cy + .5}H${cx + R + 10}`} className="arc-horizon" />
      </svg>
      <span className="arc-n"><b className="num">{done}</b><small>of {total || 0}</small></span>
    </div>
  )
}

/** The one card that matters now: set large, with two quiet actions. */
function UpNext({ c, late }: { c: Card; late: boolean }) {
  const s = useAppState()
  const sp = c.spaceId ? s.spaces.find(x => x.id === c.spaceId) : undefined
  const steps = c.checklist.length ? `${c.checklist.filter(x => x.done).length} of ${c.checklist.length} steps` : ''
  return (
    <section className="upnext" aria-label="Up next">
      <span className="eyebrow">Up next</span>
      <div className="un-row">
        <button className="un-title" data-card-id={c.id} onClick={() => setUI({ card: c.id })}>{c.title || 'Untitled'}</button>
        <div className="un-actions">
          <button className="un-link" onClick={() => dispatchEvent(new CustomEvent('desk:focus-on', { detail: { id: c.id, title: c.title || 'Untitled' } }))}><Icon n="play" s={13} />Focus</button>
          <button className="un-link" onClick={() => finish(c)}><Icon n="checks" s={14} />Done</button>
        </div>
      </div>
      <p className="un-meta">{late ? <em className="late">Overdue · {formatDue(c.due!)}</em> : c.time ? formatTime(c.time) : 'Today'}{sp && <> · {sp.name}</>}{steps && <> · {steps}</>}</p>
    </section>
  )
}

/** Stable small rotation per card, so the cards look placed by hand but never jump. */
const tiltOf = (id: string) => { let h = 0; for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0; return ((Math.abs(h) % 5) - 2) * 0.45 }

/** An index card: cream stock, a fine rule under the heading, tilts toward your pointer. */
function IndexCard({ c, i }: { c: Card; i: number }) {
  const s = useAppState()
  const sp = c.spaceId ? s.spaces.find(x => x.id === c.spaceId) : undefined
  const late = !c.doneAt && c.due && c.due < todayKey()
  return (
    <div className={'note' + (c.doneAt ? ' done' : '')} data-card-id={c.id} role="button" tabIndex={0}
      style={{ '--r': `${tiltOf(c.id)}deg`, '--i': i, '--sticky': `var(--st${sp ? sp.color % 8 : 'y'})` } as CSSProperties}
      onClick={() => setUI({ card: c.id })} onKeyDown={e => { if (e.key === 'Enter') setUI({ card: c.id }) }}>
      <div className="ix-top">
        <span className={late ? 'late' : ''}>{late ? `Overdue · ${formatDue(c.due!)}` : c.time ? formatTime(c.time) : 'Today'}</span>
        <Check on={!!c.doneAt} onToggle={() => finish(c)} label={c.doneAt ? 'Mark as not done' : 'Mark as done'} />
      </div>
      <div className="t">{c.title || 'Untitled'}</div>
      <div className="note-meta">
        {sp && <span>{sp.name}</span>}
        {c.labels.length > 0 && <span className="ix-labels">{c.labels.map(l => <i key={l} style={{ background: lab(l) }} />)}</span>}
        {c.checklist.length > 0 && <span className="mbar" aria-label={`${c.checklist.filter(x => x.done).length} of ${c.checklist.length} steps`}><i style={{ width: `${(c.checklist.filter(x => x.done).length / c.checklist.length) * 100}%` }} /></span>}
      </div>
    </div>
  )
}

/** The next seven days as quiet columns. */
function Week({ cards, today }: { cards: Card[]; today: string }) {
  const s = useAppState()
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i + 1))
  return (
    <section className="sec">
      <h2>This week<span className="c num">{cards.length}</span></h2>
      <div className="week">
        {days.map(d => {
          const list = cards.filter(c => c.due === d), dt = dateOf(d)
          return (
            <div key={d} className={'day' + (list.length ? '' : ' empty') + (dt.getDay() % 6 === 0 ? ' weekend' : '')}>
              <div className="dh"><span>{WEEKDAYS[dt.getDay()]}</span><b className="num">{dt.getDate()}</b></div>
              {list.slice(0, 4).map(c => {
                const sp = c.spaceId ? s.spaces.find(x => x.id === c.spaceId) : undefined
                return (
                  <button key={c.id} data-card-id={c.id} className="wk-item" onClick={() => setUI({ card: c.id })}>
                    <i style={{ background: sp ? lab(sp.color) : 'var(--faint)' }} />
                    <span>{c.time && <small className="num">{formatTime(c.time)}</small>}{c.title}</span>
                  </button>
                )
              })}
              {list.length > 4 && <span className="wk-more">+{list.length - 4}</span>}
            </div>
          )
        })}
      </div>
    </section>
  )
}

/** The inbox as a tray: send things to today or tomorrow in one tap. */
function Tray({ cards, today }: { cards: Card[]; today: string }) {
  const send = (c: Card, due: string, label: string) => { updateCard(c.id, { due }); feel('tap'); toast(`Moved to ${label}`, undo) }
  return (
    <section className="sec tray">
      <h2>Inbox<span className="c num">{cards.length}</span></h2>
      {cards.map(c => (
        <div key={c.id} className="tray-row">
          <CardRow c={c} />
          <span className="triage">
            <button onClick={() => send(c, today, 'today')}>Today</button>
            <button onClick={() => send(c, addDays(today, 1), 'tomorrow')}>Tomorrow</button>
          </span>
        </div>
      ))}
    </section>
  )
}
