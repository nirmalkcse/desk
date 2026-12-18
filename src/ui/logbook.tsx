/*
 * The logbook: a quiet record of wins. Each day is a stamp on a hairline spine; each finished card
 * gets a hand-drawn tick in its space's colour, inked in as you arrive. The week sits on top as
 * two numbers and seven bars. Hover a line to reopen it; filter by swatch; copy the week for a standup.
 */
import { useMemo, useState, type CSSProperties } from 'react'
import type { Card, ID } from '../lib/types'
import { addDays, dateOf, daysBetween, keyOf, todayKey, WEEKDAYS } from '../lib/dates'
import { finishedBetween, toggleDone, undo, useAppState } from '../lib/store'
import { Icon, lab } from './bits'
import { setUI, toast } from './ui'
import { Glyph } from './Glyph'
import { kindOf } from '../lib/kinds'
import { feel, pulse } from '../lib/feel'
import { Empty } from './States'

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(' ', '').toLowerCase()
const mins = (m: number) => (m >= 60 ? `${Math.round(m / 6) / 10} h` : `${m} min`)

export function Logbook() {
  const s = useAppState()
  const [only, setOnly] = useState<ID | null>(null)
  const [going, setGoing] = useState<ID[]>([])
  const today = todayKey()
  const spaceOf = (id: ID | null) => (id ? s.spaces.find(x => x.id === id) : undefined)

  const all = useMemo(() => finishedBetween(s, addDays(today, -90), '9'), [s.cards, today]) // eslint-disable-line react-hooks/exhaustive-deps
  const shown = only ? all.filter(c => c.spaceId === only) : all
  const days = useMemo(() => {
    const m = new Map<string, { cards: Card[]; focus: number }>()
    const get = (k: string) => m.get(k) ?? (m.set(k, { cards: [], focus: 0 }), m.get(k)!)
    shown.forEach(c => get(keyOf(new Date(c.doneAt!))).cards.push(c))
    if (!only) s.events.filter(e => e.kind === 'focus' && daysBetween(keyOf(new Date(e.at)), today) <= 90).forEach(e => { get(keyOf(new Date(e.at))).focus += Number(e.text) || 0 })
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]))
  }, [shown, s.events, only, today])

  // The week at a glance: seven bars, today last.
  const week = Array.from({ length: 7 }, (_, i) => {
    const k = addDays(today, i - 6)
    const d = days.find(([x]) => x === k)?.[1]
    return { k, n: d?.cards.length ?? 0, focus: d?.focus ?? 0 }
  })
  const peak = Math.max(1, ...week.map(w => w.n))
  const total = week.reduce((n, w) => n + w.n, 0), focus = week.reduce((n, w) => n + w.focus, 0)
  // Days in a row with something finished (today counts once it has a win).
  const doneDays = new Set(all.map(c => keyOf(new Date(c.doneAt!))))
  let streak = 0
  for (let i = doneDays.has(today) ? 0 : 1; doneDays.has(addDays(today, -i)); i++) streak++
  const worked = s.spaces.filter(sp => !sp.archivedAt && all.some(c => c.spaceId === sp.id))

  const jump = (k: string) => {
    const el = document.getElementById(`day-${k}`)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'start' }); pulse(el, 'lit'); feel('tap')
  }
  const reopen = (c: Card) => {
    setGoing(g => [...g, c.id]); feel('tap')
    setTimeout(() => { toggleDone(c.id); setGoing(g => g.filter(x => x !== c.id)); toast('Reopened', undo) }, 280)
  }
  const copyWeek = async () => {
    const recent = shown.filter(c => daysBetween(keyOf(new Date(c.doneAt!)), today) < 7)
    const groups = new Map<string, string[]>()
    recent.forEach(c => { const n = spaceOf(c.spaceId)?.name ?? 'Inbox'; groups.set(n, [...(groups.get(n) ?? []), c.title || 'Untitled']) })
    const text = [`This week · ${recent.length} finished${focus && !only ? ` · ${mins(focus)} focus` : ''}`, ...[...groups].flatMap(([n, t]) => ['', n, ...t.map(x => `- ${x}`)])].join('\n')
    try { await navigator.clipboard.writeText(text); toast('Week copied'); feel('success') } catch { toast('Couldn’t copy') }
  }

  return (
    <div className="page lb">
      <header className="lb-mast">
        <div className="lb-words">
          <span className="eyebrow">Logbook{only ? ` · ${spaceOf(only)?.name}` : ''}</span>
          <h1 className="lb-big"><b className="num">{total}</b> finished this week</h1>
          <p className="lb-line">
            {!only && focus > 0 && <span>{mins(focus)} of focus</span>}
            {streak > 1 && <span>{streak}-day streak</span>}
            {total > 0 && <button className="lb-copy" onClick={copyWeek}><Icon n="note" s={14} />Copy week</button>}
          </p>
        </div>
        <div className="lb-week" aria-label="This week">
          {week.map(w => (
            <button key={w.k} className={'lb-bar' + (w.k === today ? ' now' : '')} onClick={() => jump(w.k)} disabled={!w.n && !w.focus}
              aria-label={`${WEEKDAYS[dateOf(w.k).getDay()]}: ${w.n} finished`} style={{ '--h': w.n / peak } as CSSProperties}>
              <em className="num" data-i={w.n || ''} /><i /><span data-i={WEEKDAYS[dateOf(w.k).getDay()].slice(0, 2)} />
            </button>
          ))}
        </div>
      </header>
      {worked.length > 1 && (
        <div className="lb-filter" role="group" aria-label="Filter by space">
          <button className={'lb-chip' + (!only ? ' on' : '')} aria-pressed={!only} onClick={() => { setOnly(null); feel('tap') }}>All</button>
          {worked.map(sp => (
            <button key={sp.id} className={'lb-chip' + (only === sp.id ? ' on' : '')} aria-pressed={only === sp.id}
              onClick={() => { setOnly(only === sp.id ? null : sp.id); feel('tap') }}><Glyph kind={kindOf(sp)} color={lab(sp.color)} size={20} />{sp.name}</button>
          ))}
        </div>
      )}

      <ol className="lb-days">
        {days.map(([k, d], di) => {
          const date = dateOf(k), diff = daysBetween(k, today)
          return (
            <li key={k} id={`day-${k}`} className="lb-day" style={{ '--di': Math.min(di, 6) } as CSSProperties}>
              <div className="lb-stamp">
                <span>{diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : WEEKDAYS[date.getDay()]}</span>
                <b className="num">{date.getDate()}</b>
              </div>
              <div className="lb-items">
                {d.cards.sort((a, b) => b.doneAt! - a.doneAt!).map((c, j) => {
                  const sp = spaceOf(c.spaceId)
                  return (
                    <div key={c.id} data-card-id={c.id} role="group" aria-roledescription="card" tabIndex={0} className={'lb-item' + (going.includes(c.id) ? ' going' : '')}
                      style={{ '--c': sp ? lab(sp.color) : 'var(--muted)', '--j': Math.min(j, 8) } as CSSProperties}
                      onClick={() => setUI({ card: c.id })} onKeyDown={e => { if (e.key === 'Enter') setUI({ card: c.id }) }}>
                      <svg className="lb-tick" viewBox="0 0 20 20" aria-hidden="true"><path d="M4.2 10.8c1.4 1.2 2.6 2.5 3.7 3.9C10 10.6 12.6 7.4 16 4.8" /></svg>
                      <span className="lb-t">{c.title || 'Untitled'}</span>
                      {!only && <span className="lb-sp">{sp?.name ?? 'Inbox'}</span>}
                      <span className="lb-end">
                        <time className="num">{clock(c.doneAt!)}</time>
                        <button className="lb-reopen" onClick={e => { e.stopPropagation(); reopen(c) }}>Reopen</button>
                      </span>
                    </div>
                  )
                })}
                {d.focus > 0 && <div className="lb-focus"><i aria-hidden="true" />{mins(d.focus)} focus</div>}
              </div>
            </li>
          )
        })}
      </ol>
      {!days.length && <Empty draw={{ page: 'logbook' }} says="Finish a card and it’s written in here, on the day you did it." action={{ label: 'Go to my desk', run: () => { location.hash = 'desk' } }} />}
    </div>
  )
}
