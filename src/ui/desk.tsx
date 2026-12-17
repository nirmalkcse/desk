/*
 * The desk: today, laid out like a well-kept desk.
 *   Masthead: the date set like a magazine cover, and how much is left today.
 *   Up next: the one card that matters now, with Focus and Done right there.
 *   Later today: sticky notes. The paper is rendered (tools/notes), the writing is yours.
 *   The week: seven quiet columns. The tray: inbox items you can send to today or tomorrow.
 */
import { useOn } from '../lib/calendars'
import { everyone, meetOf } from '../lib/meet'
import { useMemo, useRef, useState } from 'react'
import type { Card } from '../lib/types'
import { addDays, dateOf, formatDue, formatTime, todayKey, WEEKDAYS, keyOf } from '../lib/dates'
import { cardsIn, dueBetween, finishedBetween, hasSample, loadSample, setDueMany, undo, updateCard, useAppState } from '../lib/store'
import { useAuth } from '../lib/auth'
import { feel } from '../lib/feel'
import { go } from './route'
import { Glyph, PAGE_COLOR } from './Glyph'
import { CardRow, finish } from './cards'
import { Icon, lab } from './bits'
import { setUI, toast } from './ui'
import { Section } from './views'
import { Lamp } from './Lamp'
import { Handed } from './Handover'
import { ForYou } from './Post'
import { StickyNote, stuckIds, tidyUp } from './notes'
import { useRow } from './stickies'
import { usePlaces } from './paper/places'

const greeting = (h: number) => (h >= 1 && h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening')

export function Desk() {
  const s = useAppState()
  const now = new Date(), today = todayKey(now)
  const me = useAuth()?.user.id
  const { late, due, inbox, soon, doneToday } = useMemo(() => {
    const away = new Set(s.spaces.filter(x => x.archivedAt).map(x => x.id)), here = (c: Card) => !(c.spaceId && away.has(c.spaceId))
    const open = dueBetween(s, '', addDays(today, 7)).filter(c => !c.doneAt && here(c))
    const byDue = (a: Card, b: Card) => (a.due! + (a.time ?? '99')).localeCompare(b.due! + (b.time ?? '99'))
    const doneToday = finishedBetween(s, today, today).filter(c => here(c) && (c.due === today || !c.spaceId))
    return {
      late: open.filter(c => c.due && c.due < today).sort(byDue),
      due: [...open.filter(c => c.due === today).sort(byDue), ...doneToday.filter(c => c.due === today)],
      inbox: cardsIn(s, null).filter(c => !c.doneAt && !c.due), // undated only: dated ones live in Today or This week
      soon: open.filter(c => c.due && c.due > today && c.due <= addDays(today, 7)).sort(byDue),
      doneToday,
    }
  }, [s.cards, s.spaces, today]) // eslint-disable-line react-hooks/exhaustive-deps
  const mine = useMemo(() => (me ? s.cards.filter(c => c.assignee === me && !c.doneAt && !c.archivedAt && !(c.due && c.due <= addDays(today, 7))) : []), [s.cards, me, today])
  const todays = [...late, ...due]
  const next = todays.find(c => !c.doneAt)
  const places = usePlaces()
  const rest = todays.filter(c => c !== next && !places[c.id]) // the ones you've stuck somewhere are there, not here
  const moved = stuckIds(s, places)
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
        <Lamp className="mast-lamp" size={44} />
        <p className="mast-hello">{greeting(h)}.<span> {left ? `${left} ${left === 1 ? 'thing' : 'things'} today.` : total ? 'Today is done.' : 'A clear day.'}</span>
          <OnToday today={today} me={me} />
          {late.length > 0 && <button className="mast-act" onClick={() => { setDueMany(late.map(c => c.id), today); feel('success'); toast(`${late.length} brought to today`, undo) }}>Bring {late.length} overdue to today</button>}
        </p>
      </header>

      {!hasSample(s) && s.spaces.filter(x => !x.archivedAt).length <= 1 && s.cards.length < 12 && (
        <p className="sample-hint"><button className="linkish" onClick={() => { const sp = loadSample(); go(`s-${sp}`); toast('Sample added', undo) }}>Load a sample workspace</button></p>
      )}

      <ForYou />
      <Handed />
      {next && <UpNext c={next} late={late.includes(next)} />}

      {(rest.length > 0 || moved.length > 0) && (
        <section className="sec">
          <h2>{next ? 'Later today' : 'Today'}<span className="c num">{rest.length}</span>
            {moved.length > 0 && <button className="sec-act tidy" onClick={tidyUp}>Tidy up</button>}
            {h >= 16 && rest.some(c => !c.doneAt) && <button className="sec-act" onClick={() => { const ids = rest.filter(c => !c.doneAt).map(c => c.id); setDueMany(ids, addDays(today, 1)); feel('tap'); toast(`${ids.length} moved to tomorrow`, undo) }}>Move to tomorrow</button>}
          </h2>
          <Wall cards={rest} />
        </section>
      )}

      {soon.length > 0 && <Week cards={soon} today={today} />}
      <Section title="Assigned to me" cards={mine} spaces />
      {inbox.length > 0 && <Tray cards={inbox} today={today} />}
      {nothing && <div className="calm"><Glyph kind="desk" color={PAGE_COLOR.desk} size={44} /><p>All clear</p></div>}
    </div>
  )
}

/** What's still ahead on today's calendar, in a line. */
function OnToday({ today, me }: { today: string; me?: string }) {
  const s = useAppState(), on = useOn(), now = Date.now(), time = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const meets = me ? s.things.filter(t => t.type === 'meet').flatMap(t => { const d = meetOf(t); return d.at && !d.off && keyOf(new Date(d.at)) === today && everyone(t).includes(me) ? [{ start: d.at, end: d.at + d.minutes * 60_000, title: t.name || 'a meeting' }] : [] }) : []
  const next = [...(on.get(today) ?? []).filter(e => !e.day), ...meets].filter(e => e.end > now).sort((a, b) => a.start - b.start); if (!next.length) return null
  return <span className="mast-on">{next[0].start <= now ? `Now: ${next[0].title}, until ${time(next[0].end)}.` : `${next[0].title} at ${time(next[0].start)}${next[1] ? `, then ${next[1].title} at ${time(next[1].start)}` : ''}.`}{next.length > 2 && ` ${next.length - 2} more.`}</span>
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
      {c.next && <p className="un-next"><span>Next, I’ll</span> {c.next}</p>}
      <p className="un-meta">{late ? <em className="late">Overdue · {formatDue(c.due!)}</em> : c.time ? formatTime(c.time) : 'Today'}{sp && <> · {sp.name}</>}{steps && <> · {steps}</>}</p>
    </section>
  )
}

const WALL = 14
/** Today's notes, in a row until you stick them somewhere. */
function Wall({ cards }: { cards: Card[] }) {
  const ref = useRef<HTMLDivElement>(null), [all, setAll] = useState(false)
  // Nobody can work from a wall of three hundred notes. The first few, and the rest when you ask.
  const some = all || cards.length <= WALL + 4 ? cards.slice(0, 200) : cards.slice(0, WALL), more = cards.length - some.length
  useRow(ref, some.map(c => c.id).join())
  return <>
    <div className="wall" ref={ref}>{some.map((x, i) => <StickyNote key={x.id} c={x} i={i} />)}</div>
    {more > 0 && !all && <button className="wall-more" onClick={() => setAll(true)}>{more.toLocaleString()} more</button>}
    {more > 0 && all && <p className="sub">{more.toLocaleString()} more. Search, or open a space, to find them.</p>}
  </>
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
