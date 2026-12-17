/*
 * The rail: where you are. The dock is what you're doing.
 * A column of porcelain keys. A soft light glides to whichever key you're near, and the keys
 * swell a little as you pass, like a dock. Rest on a key and a peek card slides out beside it:
 * a live miniature of that place, with a field to add to it, so you can look in without leaving.
 * Wide screens only; on phones the dock's fan does this job.
 */
import { canSeal, newPrivateId } from '../rooms/sealed'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { Space } from '../lib/types'
import { addSpace, cardsIn, cardsOf, colsOf, countOf, dueBetween, finishedBetween, inDrawer, liveSpaces, newRoomId, rememberRoom, toggleDone, undo, useAppState } from '../lib/store'
import { addDays, dateOf, formatDue, keyOf, todayKey, WEEKDAYS } from '../lib/dates'
import { Icon, capture, lab, shake } from './bits'
import { go } from './route'
import { Glyph, PAGE_COLOR, type GlyphKind } from './Glyph'
import { kindOf } from '../lib/kinds'
import { toast } from './ui'
import { feel, pulse } from '../lib/feel'
import { Lamp } from './Lamp'
import { Mark } from './Logo'
import { PRESETS } from '../lib/presets'
import { usePost } from '../lib/post'

type Peek = { key: string; top: number }

export function Rail({ route }: { route: string }) {
  const s = useAppState()
  const [peek, setPeek] = useState<Peek | null>(null)
  const [rest, setRest] = useState<string | null>(null) // just navigated from this key: no peek until you move off it
  const [light, setLight] = useState<{ top: number; h: number } | null>(null)
  const rail = useRef<HTMLElement>(null)
  const timer = useRef<number>(0)

  const spaces = liveSpaces(s), fresh = usePost().list.filter(n => !n.seen).length

  const show = (key: string, el: HTMLElement) => {
    const r = el.getBoundingClientRect(), base = rail.current!.getBoundingClientRect()
    setLight({ top: r.top - base.top, h: r.height })
    window.clearTimeout(timer.current)
    if (rest === key) return
    const open = () => setPeek({ key, top: r.top + r.height / 2 })
    if (peek) open(); else timer.current = window.setTimeout(open, 140)
  }
  const hide = () => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => { setPeek(null); setLight(null) }, 180) }
  const keep = () => window.clearTimeout(timer.current)
  useEffect(() => { window.clearTimeout(timer.current); setPeek(null) }, [route])
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const key = ({ k, href, label, kind, color, ring, onClick }: { k: string; href?: string; label: string; kind: GlyphKind | 'new'; color?: string; ring?: number; onClick?: () => void }) => {
    const on = href ? route === href.slice(1) : false
    const body = <>
      {kind === 'new' ? <span className="rk-new" aria-hidden="true"><Icon n="plus" s={15} /></span> : <Glyph kind={kind} color={color!} size={36} />}
      {ring != null && <svg className="rk-ring" viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="22.5" /><circle cx="24" cy="24" r="22.5" className="fill" style={{ '--p': ring } as CSSProperties} /></svg>}
      {k === 'desk' && fresh > 0 && <i className="rk-new-dot" aria-label={`${fresh} for you`} />}
      <span className="sr">{label}</span>
    </>
    const common = {
      className: 'rl rk' + (on ? ' on' : '') + (peek?.key === k ? ' peeking' : ''), 'aria-label': label,
      onPointerEnter: (e: React.PointerEvent<HTMLElement>) => show(k, e.currentTarget), onFocus: (e: React.FocusEvent<HTMLElement>) => show(k, e.currentTarget),
      onPointerLeave: () => { if (rest === k) setRest(null) },
    }
    return href
      ? <a href={href} aria-current={on ? 'page' : undefined} {...common} onClick={() => { window.clearTimeout(timer.current); feel('tap'); setRest(k); setPeek(null) }}>{body}</a>
      : <button {...common} onClick={() => { feel('tap'); onClick?.() }}>{body}</button>
  }

  return (
    <nav className="rail" aria-label="Places" ref={rail} onPointerLeave={hide} onPointerEnter={keep} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) hide() }}>
      <span className={'rail-light' + (light ? ' on' : '')} style={light ? { '--y': `${light.top}px`, '--h': `${light.h}px` } as CSSProperties : undefined} aria-hidden="true" />
      <div className="rail-deck">
        <a className="brand" href="#desk" aria-label="Desk, home" onClick={() => feel('tap')}><Mark size={27} /></a>
        {key({ k: "desk", href: "#desk", label: "Desk", kind: "desk", color: PAGE_COLOR.desk })}
        {key({ k: "logbook", href: "#logbook", label: "Logbook", kind: "logbook", color: PAGE_COLOR.logbook })}
        <i className="rail-rule" />
        {spaces.map(sp => <span key={sp.id} style={{ display: 'contents' }}>{key({ k: sp.id, href: `#s-${sp.id}`, label: sp.name, kind: kindOf(sp), color: lab(sp.color) })}</span>)}
        {key({ k: "new", label: "New space", kind: "new", onClick: () => { const el = document.querySelector<HTMLElement>('.rail .rk:has(.rk-new)'); if (el) { window.clearTimeout(timer.current); const r = el.getBoundingClientRect(); setPeek({ key: 'new', top: r.top + r.height / 2 }) } } })}
      </div>
      <div className="rail-foot">
        <Lamp />
        {key({ k: "rooms", href: s.rooms[0] ? `#room-${s.rooms[0].id}` : undefined, label: "Rooms", kind: "rooms", color: PAGE_COLOR.rooms, onClick: () => { const id = newRoomId(); rememberRoom(id, 'Study room'); go(`room-${id}`) } })}
        {key({ k: "drawer", href: "#drawer", label: "Drawer", kind: "drawer", color: PAGE_COLOR.drawer })}
      </div>
      {peek && (
        <PeekCard key={peek.key} center={peek.top} onPointerEnter={keep} onPointerLeave={hide}>
          <PeekBody k={peek.key} close={() => setPeek(null)} />
        </PeekCard>
      )}
    </nav>
  )
}

// Centred on its key, but always kept inside the window.
function PeekCard({ center, children, ...rest }: { center: number; children: ReactNode; onPointerEnter: () => void; onPointerLeave: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [top, setTop] = useState(center)
  useLayoutEffect(() => {
    const h = ref.current?.offsetHeight ?? 0
    setTop(Math.min(Math.max(center - h / 2, 16), window.innerHeight - h - 16))
  }, [center, children])
  return <div ref={ref} className="peek" style={{ '--top': `${top}px`, '--nub': `${center - top}px` } as CSSProperties} {...rest}>{children}</div>
}

function PeekBody({ k, close }: { k: string; close: () => void }) {
  const s = useAppState()
  const today = todayKey()
  if (k === 'desk') {
    const due = dueBetween(s, '', today).filter(c =>  (!c.doneAt || keyOf(new Date(c.doneAt)) === today))
    return <>
      <PeekHead title="Today" meta={due.length ? `${due.filter(c => c.doneAt).length} of ${due.length} done` : 'Nothing due'} href="#desk" close={close} />
      <div className="pk-list">
        {due.slice(0, 5).map(c => (
          <button key={c.id} className={'pk-todo' + (c.doneAt ? ' done' : '')} onClick={e => { toggleDone(c.id); feel(c.doneAt ? 'tap' : 'success'); pulse(e.currentTarget, 'settle') }}>
            <i aria-hidden="true" /><span>{c.title}</span>
          </button>
        ))}
      </div>
      <QuickAdd spaceId={null} label="Inbox" />
    </>
  }
  if (k === 'logbook') {
    const week = Array.from({ length: 7 }, (_, i) => { const d = addDays(today, i - 6); return { d, n: finishedBetween(s, d, d).length } })
    const peak = Math.max(1, ...week.map(w => w.n)), total = week.reduce((n, w) => n + w.n, 0)
    return <>
      <PeekHead title="Logbook" meta={`${total} finished this week`} href="#logbook" close={close} />
      <div className="pk-week">{week.map(w => <span key={w.d} className={w.d === today ? 'now' : ''}><i style={{ '--h': w.n / peak } as CSSProperties} />{WEEKDAYS[dateOf(w.d).getDay()][0]}</span>)}</div>
    </>
  }
  if (k === 'rooms') return <>
    <PeekHead title="Rooms" meta="Voice, timer, notes, whiteboard" close={close} />
    <div className="pk-list">
      {s.rooms.slice(0, 5).map(r => <a key={r.id} className="pk-link" href={`#room-${r.id}`} onClick={close}><Icon n="sound" s={15} /><span>{r.name}</span></a>)}
      <button className="pk-link strong" onClick={() => { const id = newRoomId(); rememberRoom(id, 'Study room'); close(); go(`room-${id}`) }}><Icon n="plus" s={15} /><span>New room</span></button>
      {canSeal() && <button className="pk-link" title="Only people with its link can read it. Not even this server can" onClick={() => { const id = newPrivateId(); rememberRoom(id, 'Private room'); close(); go(`room-${id}`) }}><Icon n="keys" s={15} /><span>New private room</span></button>}
    </div>
  </>
  if (k === 'drawer') {
    const n = inDrawer(s).length + s.spaces.filter(x => x.archivedAt).length
    return <PeekHead title="Drawer" meta={n ? `${n} archived` : 'Empty'} href="#drawer" close={close} />
  }
  if (k === 'new') return <NewSpace close={close} />
  const sp = s.spaces.find(x => x.id === k)
  return sp ? <SpacePeek sp={sp} close={close} /> : null
}

function SpacePeek({ sp, close }: { sp: Space; close: () => void }) {
  const s = useAppState()
  const all = cardsOf(s, sp.id)
  const done = countOf(s, sp.id).done
  const pct = all.length ? Math.round(done / all.length * 100) : 0
  const next = all.filter(c => !c.doneAt && c.due).sort((a, b) => a.due!.localeCompare(b.due!))[0]
  const cols = colsOf(s, sp.id)
  return <>
    <PeekHead title={sp.name} meta={`${all.length - done} open · ${pct}%`} href={`#s-${sp.id}`} close={close} glyph={<Glyph kind={kindOf(sp)} color={lab(sp.color)} size={30} />} />
    <i className="pk-bar" style={{ '--p': pct / 100, '--c': lab(sp.color) } as CSSProperties} />
    {/* the board in miniature: one line per card, column by column */}
    <div className="pk-board" style={{ gridTemplateColumns: `repeat(${Math.min(cols.length, 5)}, 1fr)` }}>
      {cols.slice(0, 5).map(col => {
        const cs = cardsIn(s, col.id).filter(c => !c.archivedAt)
        return (
          <div key={col.id} className="pk-col">
            <div className="pk-stack">{cs.slice(0, 6).map(c => <i key={c.id} className={c.doneAt ? 'done' : ''} />)}{cs.length > 6 && <small>+{cs.length - 6}</small>}</div>
            <span>{col.name}</span>
          </div>
        )
      })}
    </div>
    {next && <p className="pk-next"><span>Next</span>{next.title}<em>{formatDue(next.due!)}</em></p>}
    <QuickAdd spaceId={sp.id} label={sp.name} />
  </>
}

function PeekHead({ title, meta, href, close, glyph }: { title: string; meta: string; href?: string; close: () => void; glyph?: ReactNode }) {
  const head = <>{glyph}<span><b>{title}</b><small>{meta}</small></span></>
  return href ? <a className="pk-head" href={href} onClick={close}>{head}</a> : <div className="pk-head">{head}</div>
}

function QuickAdd({ spaceId, label }: { spaceId: string | null; label: string }) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <form className="pk-add" onSubmit={e => {
      e.preventDefault()
      const v = ref.current!.value
      if (!capture(v, spaceId)) { shake(ref.current); return }
      ref.current!.value = ''; feel('success'); pulse(ref.current!.parentElement, 'bloom'); toast(`Added to ${label}`, undo)
    }}>
      <Icon n="plus" s={14} /><input ref={ref} placeholder={`Add to ${label}`} aria-label={`Add to ${label}`} />
    </form>
  )
}

function NewSpace({ close }: { close: () => void }) {
  const ref = useRef<HTMLInputElement>(null), [kind, setKind] = useState('plain')
  useEffect(() => { ref.current?.focus() }, [])
  return (
    <form className="pk-newspace" onSubmit={e => {
      e.preventDefault()
      const v = ref.current!.value.trim()
      if (!v) { shake(ref.current); return }
      const id = addSpace(v, PRESETS.find(p => p.id === kind)); close(); go(`s-${id}`); feel('success')
    }}>
      <b>New space</b>
      <input ref={ref} className="input" placeholder="Name" aria-label="Space name" onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); close() } }} />
      <div className="presets" role="radiogroup" aria-label="Start from">{PRESETS.map(p => <button type="button" key={p.id} role="radio" aria-checked={kind === p.id} className={kind === p.id ? 'on' : ''} onClick={() => { setKind(p.id); feel('tap'); ref.current?.focus() }}>{p.name}<small>{p.says}</small></button>)}</div>
      <button className="btn primary">Create</button>
    </form>
  )
}
