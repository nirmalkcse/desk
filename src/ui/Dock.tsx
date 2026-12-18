/*
 * The dock: one capsule that knows where you are and listens.
 *   [ where you are ▴ ]  [ type to add, or search… ]  [ focus ◔ 18:42 ]  [ you ]
 * Tap "where you are" (or press [ and ]) and your spaces fan out above it like a hand of cards.
 * Type and Enter adds to the current place; a few letters search everything. While you focus,
 * the dock's own bottom edge fills up as the progress bar.
 */
import { canSeal, newPrivateId } from '../rooms/sealed'
import { OrgMenu } from './org'
import { myOrgs } from '../lib/sync'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { countOf, dueBetween, finishedBetween, hasSample, liveSpaces, loadSample, newRoomId, rememberRoom, removeSample, setPref, undo, useAppState, addSpace, findSpace } from '../lib/store'
import { addDays, formatDue, formatTime, todayKey } from '../lib/dates'
import { parseQuick } from '../lib/parse'
import { useAuth } from '../lib/auth'
import { Icon, capture, lab, shake } from './bits'
import { Timer } from './Timer'
import { Glyph, PAGE_COLOR, type PageKind } from './Glyph'
import { kindOf } from '../lib/kinds'
import { Avatar } from './account'
import { buildItems } from './CommandMenu'
import { setUI, toast } from './ui'
import { go } from './route'
import { feel, pulse, SWITCH } from '../lib/feel'
import { switchTheme } from './daylight'

type Panel = null | 'fan' | 'me' | 'new'
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

export function Dock({ route }: { route: string }) {
  const s = useAppState()
  const auth = useAuth()
  const [panel, setPanel] = useState<Panel>(null)
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const [rooms, setRooms] = useState(false)
  const ref = useRef<HTMLElement>(null), input = useRef<HTMLInputElement>(null), newName = useRef<HTMLInputElement>(null)
  const spaces = liveSpaces(s)
  const spaceId = route.startsWith('s-') ? route.slice(2) : null
  const here = spaceId ? s.spaces.find(x => x.id === spaceId) : undefined
  const today = todayKey()

  // Where the fan can take you, in a stable order (also the 1–9 keys).
  const places = useMemo(() => [
    { r: 'desk', name: 'My desk' }, { r: 'logbook', name: 'Logbook' },
    ...spaces.map(x => ({ r: `s-${x.id}`, name: x.name })),
  ], [spaces])

  const close = () => { setPanel(null); setRooms(false) }
  useEffect(() => { close(); setQ('') }, [route]) // eslint-disable-line
  useEffect(() => {
    if (!panel && !q) return
    const off = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) { close(); setQ('') } }
    addEventListener('pointerdown', off, true)
    return () => removeEventListener('pointerdown', off, true)
  }, [panel, q])
  useEffect(() => {
    const focus = () => { input.current?.focus(); input.current?.select() }
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (panel || q)) { e.stopPropagation(); close(); setQ(''); input.current?.blur(); return }
      if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === '/') { e.preventDefault(); focus() }
      else if (e.key === '[' || e.key === ']') {
        const i = Math.max(0, places.findIndex(p => p.r === route))
        const next = places[(i + (e.key === ']' ? 1 : places.length - 1)) % places.length]
        go(next.r); feel('tap')
      } else if (panel === 'fan' && /^[1-9]$/.test(e.key) && places[+e.key - 1]) { go(places[+e.key - 1].r); feel('tap') }
    }
    addEventListener('desk:quickadd', focus)
    addEventListener('keydown', keys, true)
    return () => { removeEventListener('desk:quickadd', focus); removeEventListener('keydown', keys, true) }
  }, [panel, q, places, route])

  // What typing would do: add here (always first), then anything that matches.
  const parsed = parseQuick(q)
  const target = parsed.space ? findSpace(s, parsed.space) : undefined
  const results = useMemo(() => (q.trim().length >= 2 ? buildItems(s, q, () => { setQ(''); input.current?.blur() }).filter(i => !i.label.startsWith('New space') && !i.label.startsWith('Ask Claude')).slice(0, 5) : []), [q, s])
  const rows = q.trim() ? 1 + results.length : 0
  const cur = Math.min(sel, Math.max(0, rows - 1))
  const add = () => {
    const id = capture(q, here?.id ?? null)
    if (!id) { shake(input.current); return }
    setQ(''); feel('success'); pulse(input.current?.parentElement, 'bloom')
    if (!target && !here) toast('Added to inbox', undo)
  }
  const run = () => (cur === 0 ? add() : results[cur - 1]?.run())

  const leftToday = dueBetween(s, '', today).reduce((n, c) => n + (c.doneAt ? 0 : 1), 0)
  const hereName = here ? here.name : route.startsWith('org-') ? myOrgs().find(o => `org-${o.id}` === route)?.name ?? 'Organisation' : route === 'logbook' ? 'Logbook' : route === 'drawer' ? 'Drawer' : route.startsWith('room-') ? (s.rooms.find(r => `room-${r.id}` === route)?.name ?? 'Room') : 'My desk'
  const herePage: PageKind = route === 'logbook' ? 'logbook' : route === 'drawer' ? 'drawer' : route.startsWith('room-') ? 'rooms' : 'desk'
  const hereIcon = here ? <Glyph kind={kindOf(here)} color={lab(here.color)} size={30} /> : <Glyph kind={herePage} color={PAGE_COLOR[herePage]} size={30} />
  const theme = s.prefs.theme
  const week = finishedBetween(s, addDays(today, -6), '9').length

  return (
    <nav className={'dock' + (panel === 'fan' ? ' fanned' : '')} ref={ref} aria-label="Main">
      <button className="here" aria-expanded={panel === 'fan'} aria-label={`${hereName}. Switch place`} onClick={() => { setPanel(panel === 'fan' ? null : 'fan'); feel('tap') }}>
        {hereIcon}<span className="here-name">{hereName}</span><span className="chev" aria-hidden="true">▴</span>
      </button>

      <form className="say" onSubmit={e => { e.preventDefault(); run() }}>
        <Icon n="plus" s={16} />
        <input ref={input} value={q} aria-label="New card" autoComplete="off" spellCheck={false}
          placeholder="Add or search"
          onChange={e => { setQ(e.target.value); setSel(0); e.target.classList.remove('err'); if (panel) close() }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown' && rows) { e.preventDefault(); setSel((cur + 1) % rows) }
            if (e.key === 'ArrowUp' && rows) { e.preventDefault(); setSel((cur - 1 + rows) % rows) }
          }} />
      </form>

      <Timer />
      <button className="me" aria-expanded={panel === 'me'} aria-label={auth ? auth.user.name : 'Sign in to share'} onClick={() => setPanel(panel === 'me' ? null : 'me')}>
        {auth ? <Avatar u={auth.user} size={30} /> : <Icon n="space" s={18} />}
        <span className="sr">{auth ? auth.user.name : 'Sign in to share'}</span>
      </button>
      <i className="focus-edge" aria-hidden="true" />

      {q.trim() && (
        <div className="rise results" role="listbox" aria-label="Add or find">
          <button role="option" aria-selected={cur === 0} className={'res add-row' + (cur === 0 ? ' on' : '')} onMouseMove={() => setSel(0)} onClick={add}>
            <Icon n="plus" s={16} />
            <span className="grow-txt">Add “{parsed.title || q.trim()}”</span>
            <span className="chips">
              {parsed.due && <span className="chip"><Icon n="cal" s={12} />{formatDue(parsed.due)}{parsed.time ? ` · ${formatTime(parsed.time)}` : ''}</span>}
              <span className={'chip' + (parsed.space && !target ? ' miss' : '')}><Icon n="space" s={12} />{parsed.space ? (target ? target.name : `No space “${parsed.space}”`) : here ? here.name : 'Inbox'}</span>
            </span>
          </button>
          {results.map((it, i) => (
            <button key={i} role="option" aria-selected={cur === i + 1} className={'res' + (cur === i + 1 ? ' on' : '')} onMouseMove={() => setSel(i + 1)} onClick={it.run}>
              {it.kind ? <Glyph kind={it.kind} color={lab(it.color ?? 0)} size={22} /> : it.color != null ? <i className="dot" style={{ background: lab(it.color) }} /> : <Icon n={it.icon ?? 'note'} s={16} />}
              <span className="grow-txt">{it.label}</span>
            </button>
          ))}
        </div>
      )}

      {(panel === 'fan' || panel === 'new') && <div className="dock-veil" aria-hidden="true" onPointerDown={close} />}
      {panel === 'fan' && (
        <div className="fan" role="menu" aria-label="Go to">
          {places.map((p, i) => {
            const sp = p.r.startsWith('s-') ? s.spaces.find(x => `s-${x.id}` === p.r) : undefined
            const n = sp ? countOf(s, sp.id) : { all: 0, done: 0 }
            const pct = n.all ? Math.round((n.done / n.all) * 100) : 0
            const openN = sp ? n.all - n.done : p.r === 'desk' ? leftToday : week
            const meta = sp ? `${openN} open · ${pct}%` : p.r === 'desk' ? (openN ? `${openN} due today` : 'All clear today') : `${openN} done this week`
            const isHere = route === p.r
            return (
              <a key={p.r} role="menuitem" href={`#${p.r}`} className={'leaf' + (isHere ? ' on' : '')}
                style={{ '--i': i, '--n': places.length + 2, '--c': sp ? lab(sp.color) : p.r === 'desk' ? 'var(--graphite)' : 'var(--sand)' } as CSSProperties}>
                <span className="leaf-top">
                  <Glyph kind={sp ? kindOf(sp) : (p.r as PageKind)} color={sp ? lab(sp.color) : PAGE_COLOR[p.r as PageKind]} size={38} />
                  {i < 9 && <span className="leaf-key num">{i + 1}</span>}
                </span>
                {sp && <span className="leaf-fill" style={{ '--p': pct / 100 } as CSSProperties} aria-hidden="true" />}
                <span className="leaf-text">
                  <b>{p.name}</b>
                  <small>{meta}{isHere ? ' · here' : ''}</small>
                </span>
              </a>
            )
          })}
          <div className="fan-actions">
            <span className="fa-wrap">
              <button className="fa" aria-expanded={rooms} onClick={() => setRooms(!rooms)}><Icon n="sound" s={15} />Rooms</button>
              {rooms && (
                <div className="rise rooms-pop">
                  {s.rooms.slice(0, 8).map(r => <a key={r.id} className="rise-row" href={`#room-${r.id}`}><Icon n="sound" s={16} /><span className="nm">{r.name}</span></a>)}
                  {!s.rooms.length && <p className="hint">Voice, timer, notes, whiteboard</p>}
                  <button className="rise-row strong" onClick={() => { const id = newRoomId(); rememberRoom(id, 'New room'); go(`room-${id}`) }}><Icon n="plus" s={16} />New room</button>
                  {canSeal() && <button className="rise-row" title="Only people with its link can read it. Not even this server can" onClick={() => { const id = newPrivateId(); rememberRoom(id, 'Private room'); go(`room-${id}`) }}><Icon n="keys" s={16} />New private room</button>}
                </div>
              )}
            </span>
            <button className="fa" onClick={() => { setPanel('new'); setTimeout(() => newName.current?.focus(), 30) }}><Icon n="plus" s={15} />New space</button>
          </div>

        </div>
      )}

      {panel === 'new' && (
        <form className="rise" onSubmit={e => {
          e.preventDefault()
          const v = newName.current!.value.trim()
          if (!v) return shake(newName.current)
          const id = addSpace(v); close(); go(`s-${id}`); feel('success')
        }}>
          <h5>New space</h5>
          <input ref={newName} className="input" placeholder="Name" aria-label="Space name" />
        </form>
      )}

      {panel === 'me' && (
        <div className="rise me-pop">
          {auth
            ? <button className="rise-row who" onClick={() => setUI({ account: true })}><Avatar u={auth.user} size={30} /><span><b>{auth.user.name}</b><small>{auth.user.email}</small></span></button>
            : <button className="rise-row strong" onClick={() => setUI({ account: true })}><Icon n="space" s={16} />Sign in to share spaces</button>}
          <OrgMenu close={close} />
          <div className="rise-seg" role="radiogroup" aria-label="Theme">
            {(['light', 'system', 'dark'] as const).map(t => <button key={t} role="radio" aria-checked={theme === t} className={theme === t ? 'on' : ''} onClick={() => { close(); switchTheme(t) }}><Icon n={t === 'light' ? 'sun' : t === 'dark' ? 'moon' : 'board'} s={15} />{t === 'system' ? 'Auto' : t[0].toUpperCase() + t.slice(1)}</button>)}
          </div>
          <label className="rise-row toggle"><span>Sounds</span><input type="checkbox" role="switch" {...SWITCH} checked={s.prefs.sound} onChange={e => setPref('sound', e.target.checked)} /></label>
          <label className="rise-row toggle"><span>Haptics on phones</span><input type="checkbox" role="switch" {...SWITCH} checked={s.prefs.haptics !== false} onChange={e => setPref('haptics', e.target.checked)} /></label>
          <a className="rise-row" href="#drawer"><Icon n="drawer" s={16} />Drawer</a>
          <button className="rise-row" onClick={() => { close(); setUI({ io: true }) }}><Icon n="archive" s={16} />Import and export</button>
          <button className="rise-row" onClick={() => { close(); setUI({ cmd: true }) }}><Icon n="search" s={16} />Search everything</button>
          <button className="rise-row" onClick={() => { close(); setUI({ keys: true }) }}><Icon n="keys" s={16} />Shortcuts</button>
          {hasSample(s)
            ? <button className="rise-row" onClick={() => { removeSample(); close(); go('desk'); toast('Sample removed', undo) }}><Icon n="trash" s={16} />Remove sample data</button>
            : <button className="rise-row" onClick={() => { const id = loadSample(); close(); go(`s-${id}`); toast('Sample added', undo) }}><Icon n="board" s={16} />Load sample workspace</button>}
        </div>
      )}
    </nav>
  )
}

