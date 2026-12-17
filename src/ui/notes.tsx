/*
 * Sticky notes, anywhere in the app. Today's tasks start in a row on your desk; pick one up and
 * stick it wherever it helps, on this page or another. Hold it over a page in the rail and that
 * page opens with the note still in your hand.
 */
import { useEffect, useMemo, type CSSProperties } from 'react'
import { createPortal, flushSync } from 'react-dom'
import type { Card, ID, State } from '../lib/types'
import { addDays, dateOf, formatDue, formatTime, keyOf, todayKey, WEEKDAYS } from '../lib/dates'
import { cardById, getState, moveCard, undo, updateCard, useAppState } from '../lib/store'
import { feel } from '../lib/feel'
import { finish } from './cards'
import { Check, Icon, lab } from './bits'
import { setUI, toast } from './ui'
import { nudge, send, useStickies } from './stickies'
import { getPlaces, hold, putBack, release, stick, unstick, useHeld, usePlaces, type Place } from './paper/places'

/** Stable per card: how it was stuck down and which sheet it is, so notes look hand-placed but never jump. */
const hash = (id: string) => { let h = 0; for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0; return Math.abs(h) }
const TILT = [-1.7, 0.9, -0.5, 1.6, -1.1, 0.4, 1.2]
/** People write smaller when there's more to say. */
const penSize = (n: number) => (n < 24 ? 23 : n < 46 ? 20.5 : n < 80 ? 18 : 16)

/** A sticky note. The sheet (light, grain, curl, shadow) is an image tinted with the space's colour. */
export function StickyNote({ c, i = 0, at }: { c: Card; i?: number; at?: Place }) {
  const s = useAppState(), held = useHeld() === c.id, today = todayKey()
  const sp = c.spaceId ? s.spaces.find(x => x.id === c.spaceId) : undefined
  const late = !c.doneAt && c.due && c.due < today
  const when = late ? `Overdue · ${formatDue(c.due!)}` : c.due === today ? (c.time ? formatTime(c.time) : 'Today') : c.due ? formatDue(c.due) : ''
  return (
    <div className={`note sheet${hash(c.id) % 3}${c.doneAt ? ' done' : ''}${at ? ' placed' : ''}${held ? ' away' : ''}`} data-card-id={c.id} role="group" aria-roledescription="card" tabIndex={0}
      style={{ ...(at && { '--x': `${at.x}px`, top: at.y, '--w': `${at.w}px`, zIndex: at.z }), '--r': `${at?.r ?? TILT[hash(c.id) % TILT.length]}deg`, '--i': i, '--pen': `${penSize(c.title.length)}px`, '--sticky': `var(--st${sp ? sp.color % 8 : 'y'})` } as CSSProperties}
      onClick={() => setUI({ card: c.id })} onKeyDown={e => { if (e.key === 'Enter') setUI({ card: c.id }) }}>
      <div className="ix-top">
        <span className={late ? 'late' : ''}>{when}</span>
        <Check on={!!c.doneAt} onToggle={() => { if (!c.doneAt) feel('pen'); finish(c) }} label={c.doneAt ? 'Mark as not done' : 'Mark as done'} />
      </div>
      <div className="t"><span>{c.title || 'Untitled'}</span></div>
      {c.next && !c.doneAt && <div className="note-next">→ {c.next}</div>}
      <div className="note-meta">
        {sp && <span>{sp.name}</span>}
        {c.labels.length > 0 && <span className="ix-labels">{c.labels.map(l => <i key={l} style={{ background: lab(l) }} />)}</span>}
        {c.checklist.length > 0 && <span aria-label={`${c.checklist.filter(x => x.done).length} of ${c.checklist.length} steps`}>{c.checklist.filter(x => x.done).length}/{c.checklist.length}</span>}
      </div>
    </div>
  )
}

/** Notes stay up until they're finished, and through the day they were. */
const showing = (c: Card, today: string) => !c.archivedAt && (!c.doneAt || keyOf(new Date(c.doneAt)) === today)
/** Cards that are stuck somewhere, on any page. */
export function stuckIds(s: State, places: Record<ID, Place>) { const t = todayKey(); return Object.keys(places).filter(id => { const c = cardById(s, id); return c && showing(c, t) }) }

/** Every note goes back where it belongs, and you see it go. */
export function tidyUp() {
  const all = getPlaces(), ids = stuckIds(getState(), all), was = ids.map(id => [id, all[id]] as const)
  if (!ids.length) return
  feel('tap'); send(ids, () => unstick(ids), () => 'desk')
  toast('Tidied up', () => send(ids, () => putBack(was), id => all[id].page))
}

/** The notes stuck on the page you're looking at. It scrolls with it. */
export function StuckNotes({ route }: { route: string }) {
  const s = useAppState(), places = usePlaces(), today = todayKey()
  const here = useMemo(() => Object.keys(places).filter(id => places[id].page === route).map(id => cardById(s, id)).filter((c): c is Card => !!c && showing(c, today)), [s.cards, places, route, today])
  const low = Math.max(0, ...here.map(c => places[c.id].y + places[c.id].w + 40))
  return <div className="stuck">{here.map(c => <StickyNote key={c.id} c={c} at={places[c.id]} />)}{low > 0 && <i className="stuck-end" style={{ top: low }} />}</div>
}

/** Your hand: one for the whole app, so it doesn't drop anything when the page changes. */
export function NotesHand({ route }: { route: string }) {
  const s = useAppState(), id = useHeld(), today = todayKey(), c = cardById(s, id)
  usePlaces(); useEffect(nudge)
  useStickies(route, {
    onPick: hold, onEnd: release,
    // In one go, so the note is there on the page the moment your hand lets go.
    onStick: (id, at) => flushSync(() => { stick(id, at); hold(null) }),
    onDrop: (id, to) => {
      const c = cardById(getState(), id), was = getPlaces()[id]
      if (!c) return
      const back = () => { undo(); if (was) stick(id, was) }
      if (to === 'done') { if (!c.doneAt) finish(c); return }
      unstick([id])
      if (to === 'row') { toast('Back on your desk', was ? () => stick(id, was) : undefined); return }
      if (to.startsWith('col:')) { const col = getState().columns.find(x => x.id === to.slice(4)); if (col) { moveCard(id, col.id, 0); toast(`Moved to ${col.name}`, back) } return }
      updateCard(id, { due: to }); toast(`Moved to ${to === today ? 'today' : to === addDays(today, 1) ? 'tomorrow' : dateOf(to).toLocaleDateString(undefined, { weekday: 'long' })}`, back)
    },
  })
  return c ? createPortal(<Pages c={c} today={today} placed={!!getPlaces()[c.id]} />, document.body) : null
}

/** A row of calendar pages that rises while you hold a note: the places it can go. */
function Pages({ c, today, placed }: { c: Card; today: string; placed: boolean }) {
  const days = [...(c.due && c.due < today ? [today] : []), ...Array.from({ length: 7 }, (_, i) => addDays(today, i + 1))].slice(0, 7)
  return (
    <div className="pages" aria-hidden="true">
      {placed && <span className="pg row" data-drop="row" style={{ '--i': 0 } as CSSProperties}><em>Desk</em><Icon n="undo" s={21} /></span>}
      {days.map((d, i) => <span key={d} className="pg" data-drop={d} style={{ '--i': i } as CSSProperties}><em>{d === today ? 'Today' : WEEKDAYS[dateOf(d).getDay()]}</em><b className="num">{dateOf(d).getDate()}</b></span>)}
      {!c.doneAt && <span className="pg fin" data-drop="done" style={{ '--i': days.length } as CSSProperties}><em>Done</em><Icon n="checks" s={22} /></span>}
    </div>
  )
}
