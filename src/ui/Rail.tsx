/*
 * The rail: where you are. The dock is what you're doing.
 * A column of porcelain keys. A soft light glides to whichever key you're near, and the keys
 * swell a little as you pass, like a dock. Rest on a key and a peek card slides out beside it:
 * a live miniature of that place, with a field to add to it, so you can look in without leaving.
 * Wide screens only; on phones the dock's fan does this job.
 */
import { canSeal, newPrivateId } from '../rooms/ids'
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { Space } from '../lib/types'
import { addSpaceFrom, cardsIn, cardsOf, colsOf, countOf, dueBetween, finishedBetween, inDrawer, liveSpaces, newRoomId, rememberRoom, toggleDone, undo, useAppState } from '../lib/store'
import { addDays, dateOf, formatDue, keyOf, todayKey, WEEKDAYS } from '../lib/dates'
import { Icon, capture, lab, shake } from './bits'
import { go } from './route'
import { Glyph, PAGE_COLOR, type GlyphKind } from './Glyph'
import { kindOf } from '../lib/kinds'
import { toast } from './ui'
import { feel, pulse, SWITCH } from '../lib/feel'
import { Lamp } from './Lamp'
import { Mark } from './Logo'
import { PRESETS, choicesFrom, type Choices, type Preset } from '../lib/presets'
import { myTemplates, orgTemplates, removeMine } from '../lib/templates'
import { myOrgs } from '../lib/sync'
import { rememberExamples } from '../lib/examples'
import { createPortal } from 'react-dom'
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
    // New space opens only when you click it: hovering or tabbing past just lights it up.
    if (key === 'new') { if (peek && peek.key !== 'new') timer.current = window.setTimeout(() => setPeek(null), 140); return }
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
    <nav className="rail" aria-label="Places" ref={rail} onPointerLeave={() => { if (!document.querySelector('.ns-sheet')) hide() }} onPointerEnter={keep} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node) && !document.querySelector('.ns-sheet')) hide() }}>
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
      {peek?.key === 'new' && <NewSpace close={() => setPeek(null)} />}
      {peek && peek.key !== 'new' && (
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

/** "New space": pick a template on one side, make it yours on the other, and watch the board change as you do. */
function NewSpace({ close }: { close: () => void }) {
  const ref = useRef<HTMLInputElement>(null), [kind, setKind] = useState('plain')
  // Yours first, then each organisation's, then Desk's own starting points.
  const [mine, setMine] = useState<Preset[]>(myTemplates), [shared, setShared] = useState<{ org: string; name: string; list: Preset[] }[]>([])
  useEffect(() => { let on = true; void Promise.all(myOrgs().filter(o => o.role !== 'guest').map(o => orgTemplates(o.id).then(list => ({ org: o.id, name: o.name, list }), () => null)))
    .then(r => { if (on) setShared(r.filter((x): x is NonNullable<typeof x> => !!x && x.list.length > 0)) }); return () => { on = false } }, [])
  const every = [...mine, ...shared.flatMap(g => g.list), ...PRESETS]
  const preset = every.find(p => p.id === kind) ?? PRESETS[0], [c, setC] = useState<Choices>(() => choicesFrom(PRESETS[0]))
  const [on, setOn] = useState<Set<string>>(() => new Set((PRESETS[0].fields ?? []).map(f => f.name)))
  useEffect(() => { ref.current?.focus(); const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }; addEventListener('keydown', esc, true); return () => removeEventListener('keydown', esc, true) }, [close])
  const choose = (id: string) => { const p = every.find(x => x.id === id)!; setKind(id); setC(choicesFrom(p)); setOn(new Set((p.fields ?? []).map(f => f.name))); feel('tap') }
  const setCol = (i: number, v: string) => setC({ ...c, columns: c.columns.map((x, k) => (k === i ? v : x)) })
  const create = () => {
    const name = ref.current!.value.trim() || preset.name
    const made = addSpaceFrom(name, preset, { ...c, fields: (preset.fields ?? []).filter(f => on.has(f.name)) })
    rememberExamples(made.id, made.examples); close(); go(`s-${made.id}`); feel('success'); toast(`“${name}” is ready`, undo)
  }
  const fieldsOn = (preset.fields ?? []).filter(f => on.has(f.name))
  return createPortal(
    <div className="overlay ns-overlay" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
      <form className="dialog ns-sheet pk-newspace" role="dialog" aria-label="New space" onSubmit={e => { e.preventDefault(); create() }}>
        <header className="ns-head"><b>New space</b><button type="button" className="icon" aria-label="Close" onClick={close}><Icon n="x" s={16} /></button></header>
        <div className="ns-body">
          <div className="ns-pick presets" role="radiogroup" aria-label="Start from">
            {mine.length > 0 && <h4 className="ns-group">Yours</h4>}
            {mine.map(p => <div key={p.id} className="ns-own"><button type="button" role="radio" aria-checked={kind === p.id} className={kind === p.id ? 'on' : ''} onClick={() => choose(p.id)}>{p.name}<small>{p.says}</small></button>
              <button type="button" className="mi-x" aria-label={`Remove the template ${p.name}`} onClick={() => { removeMine(p.id); setMine(myTemplates()); if (kind === p.id) choose('plain') }}><Icon n="x" s={12} /></button></div>)}
            {shared.map(g => [<h4 key={g.org} className="ns-group">{g.name}</h4>, ...g.list.map(p => <button type="button" key={p.id} role="radio" aria-checked={kind === p.id} className={kind === p.id ? 'on' : ''} onClick={() => choose(p.id)}>{p.name}<small>{p.says}</small></button>)])}
            {(mine.length > 0 || shared.length > 0) && <h4 className="ns-group">Starting points</h4>}
            {PRESETS.map(p => <button type="button" key={p.id} role="radio" aria-checked={kind === p.id} className={kind === p.id ? 'on' : ''} onClick={() => choose(p.id)}>{p.name}<small>{p.says}</small></button>)}
          </div>
          <div className="ns-make"><div className="ns-scroll">
            <input ref={ref} className="input" placeholder={preset.name} aria-label="Space name" />
            <div className="ns-preview" aria-hidden="true">
              {c.columns.filter(x => x.trim()).map((col, i) => (
                <div key={i} className="ns-col"><span>{col}</span>
                  {c.examples && (preset.examples ?? []).filter(e => e.c === i).slice(0, 3).map((e, k) => <i key={k} className="ns-card">{e.t}{k === 0 && fieldsOn.length > 0 && <em>{fieldsOn.map(f => f.name).join(' · ')}</em>}</i>)}
                </div>
              ))}
            </div>
            <section className="ns-sec"><h4>Columns</h4>
              <ol className="ns-cols">{c.columns.map((col, i) => (
                <li key={i}><input value={col} aria-label={`Column ${i + 1}`} onChange={e => setCol(i, e.target.value)} />
                  {c.columns.length > 2 && <button type="button" className="mi-x" aria-label={`Remove ${col || 'column'}`} onClick={() => setC({ ...c, columns: c.columns.filter((_, k) => k !== i) })}><Icon n="x" s={13} /></button>}</li>
              ))}</ol>
              <button type="button" className="mi-add" onClick={() => setC({ ...c, columns: [...c.columns.slice(0, -1), '', ...c.columns.slice(-1)] })}><Icon n="plus" s={13} />Add a column</button>
              <small className="ns-note">The last column is where finished cards go.</small>
            </section>
            <section className="ns-sec"><h4>Fields</h4>
              {!(preset.fields ?? []).length && <p className="ns-note none">None suggested for this one. Add your own any time from the space’s ⋯ menu.</p>}
              {(preset.fields ?? []).map(f => <label key={f.name} className="ns-sw"><span>{f.name}</span><input type="checkbox" role="switch" {...SWITCH} checked={on.has(f.name)} onChange={e => { const n = new Set(on); if (e.target.checked) n.add(f.name); else n.delete(f.name); setOn(n) }} /></label>)}
            </section>
            <section className="ns-sec">
              <label className="ns-sw"><span>Team tools<small>Sprints, points, backlog and insights</small></span><input type="checkbox" role="switch" {...SWITCH} checked={c.mode === 'team'} onChange={e => setC({ ...c, mode: e.target.checked ? 'team' : undefined })} /></label>
              {(preset.examples ?? []).length > 0 && <label className="ns-sw"><span>Start with examples<small>Real-looking work, marked as examples. Clear them in one go.</small></span><input type="checkbox" role="switch" {...SWITCH} checked={c.examples} onChange={e => setC({ ...c, examples: e.target.checked })} /></label>}
            </section>
          </div>
            <footer className="ns-foot"><button type="button" className="ns-cancel" onClick={close}>Cancel</button><button className="btn primary">Create space</button></footer>
          </div>
        </div>
      </form>
    </div>, document.body)
}
