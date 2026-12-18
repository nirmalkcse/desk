/*
 * A calm kitchen timer: focus, then a break, every fourth break a longer one. Survives reloads.
 * Tap the time to open its sheet: nudge the length, pick a preset, see today's sessions, extend or
 * finish early. Scroll over the time to nudge it a minute at a time. A block can be tied to a card
 * ("Focus" on Up next); when it ends you can mark that card done in one tap.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { getState, logFocus, setPref, useAppState } from '../lib/store'
import { keyOf, todayKey } from '../lib/dates'
import { Icon } from './bits'
import { toast } from './ui'
import { askNotifyOnce, notify, trayTitle } from '../lib/desktop'
import { countdown, feel, readyTimer, SWITCH } from '../lib/feel'
import { askNext } from './NextLine'
import { focusUntil } from '../lib/post'

type Mode = 'focus' | 'break'
interface T { mode: Mode; endAt: number | null; left: number; planned?: number; card?: { id: string; title: string } | null }
const KEY = 'desk:timer'
const load = (): T | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') } catch { return null } }
const store = (t: T) => { try { localStorage.setItem(KEY, JSON.stringify(t)) } catch { /* ignore */ } }
const fmt = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` }
const MIN = 60000
const FOCUS = [15, 25, 50, 90], BREAK = [5, 10, 15]

export function Timer() {
  const s = useAppState(), prefs = s.prefs
  const longMin = prefs.longBreakMin ?? 15, every = prefs.longEvery ?? 4, auto = !!prefs.autoNext
  const [t, setT] = useState<T>(() => load() ?? { mode: 'focus', endAt: null, left: prefs.focusMin * MIN })
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState<{ left: number; bottom: number } | null>(null)
  const [, tick] = useState(0)
  const set = (n: T) => { setT(n); store(n) }
  const left = t.endAt ? t.endAt - Date.now() : t.left
  const running = t.endAt != null
  const total = t.planned ?? (t.mode === 'focus' ? prefs.focusMin : prefs.breakMin) * MIN
  const today = todayKey()
  const sessions = s.events.filter(e => e.kind === 'focus' && keyOf(new Date(e.at)) === today)
  const todayMin = sessions.reduce((n, e) => n + (Number(e.text) || 0), 0)

  useEffect(() => {
    if (!running) { document.title = 'Desk'; trayTitle(''); return }
    const id = setInterval(() => tick(x => x + 1), 1000)
    return () => clearInterval(id)
  }, [running])

  // The last minute: a clock's ticks quickening toward the bell. Rescheduled whenever the block changes.
  useEffect(() => { if (!running || !t.endAt) return; return countdown(t.endAt, t.mode, root.current) }, [running, t.endAt, t.mode, prefs.sound])

  // While you focus, notes for you wait at the door.
  const focusing = t.mode === 'focus' ? t.endAt : null, told = useRef(false)
  useEffect(() => { if (!focusing && !told.current) return; told.current = !!focusing; focusUntil(focusing ?? 0) }, [focusing])

  // A block ends: log it, offer to close its card, then a break (a longer one every fourth time).
  const endFocus = (minutes: number) => {
    const p = getState().prefs
    logFocus(minutes, t.card?.id ?? null)
    const n = sessions.length + 1, long = (p.longEvery ?? 4) > 0 && n % (p.longEvery ?? 4) === 0
    const br = long ? (p.longBreakMin ?? 15) : p.breakMin
    const card = t.card
    // Mid-task? Leave yourself a line for when you're back. Otherwise just say it's break time.
    if (!askNext(card?.id, true)) toast(`${long ? 'Long break' : 'Break'} · ${br} min`)
    notify('Focus block done', `Nice work. Take ${br} minutes.`)
    set({ mode: 'break', endAt: Date.now() + br * MIN, left: 0, planned: br * MIN, card })
  }
  useEffect(() => {
    if (!running) return
    document.title = `${fmt(left)} · ${t.mode === 'focus' ? (t.card?.title ?? 'Focus') : 'Break'}`
    trayTitle(`${t.mode === 'focus' ? '' : 'Break '}${fmt(left)}`)
    if (left > 0) return
    feel('chime', t.mode === 'focus' ? {} : { db: -3 })
    if (t.mode === 'focus') endFocus(Math.round(total / MIN))
    else {
      const p = getState().prefs
      toast('Break over'); notify('Break over', 'Ready when you are.')
      set({ mode: 'focus', endAt: p.autoNext ? Date.now() + p.focusMin * MIN : null, left: p.focusMin * MIN, planned: p.focusMin * MIN, card: t.card })
    }
  })

  const frac = Math.min(1, Math.max(0, left / total))
  const root = useRef<HTMLDivElement>(null), tm = useRef<HTMLButtonElement>(null), sheet = useRef<HTMLDivElement>(null)
  // The dock's bottom edge is the focus progress bar: it fills as the block goes on.
  useEffect(() => {
    const dock = root.current?.closest<HTMLElement>('.dock')
    if (!dock) return
    dock.style.setProperty('--focus', running ? String(1 - frac) : '0')
    dock.classList.toggle('focusing', running && t.mode === 'focus')
    dock.classList.toggle('breaking', running && t.mode === 'break')
  })

  const toggle = () => { if (!running) askNotifyOnce(); else if (t.mode === 'focus' && total - left > MIN) askNext(t.card?.id); feel(running ? 'brake' : 'wind'); set(running ? { ...t, endAt: null, left } : { ...t, endAt: Date.now() + left, planned: total }) }
  const reset = () => { feel('unwind'); resetTo() }
  const resetTo = () => set({ mode: 'focus', endAt: null, left: prefs.focusMin * MIN, planned: prefs.focusMin * MIN, card: null })
  // Nudge the length of the block you're about to start (or add time to the running one).
  const nudge = (min: number) => {
    const ratchet = { rate: min > 0 ? 1.05 : 0.95 } // a step up rises, a step down falls
    if (running) { const add = Math.max(-left + MIN, min * MIN); set({ ...t, endAt: t.endAt! + add, planned: total + add }); feel('detent', ratchet); return }
    const next = Math.min(180 * MIN, Math.max(MIN, Math.round(left / MIN) * MIN + min * MIN))
    set({ ...t, left: next, planned: next }); feel('detent', ratchet)
  }
  const pick = (mode: Mode, m: number) => {
    setPref(mode === 'focus' ? 'focusMin' : 'breakMin', m)
    if (!running && t.mode === mode) set({ ...t, left: m * MIN, planned: m * MIN })
    feel('tap')
  }
  const finishEarly = () => { const m = Math.max(1, Math.round((total - left) / MIN)); feel('success'); endFocus(m) }

  const toggleRef = useRef(toggle); toggleRef.current = toggle
  const tRef = useRef(t); tRef.current = t
  useEffect(() => {
    const f = () => toggleRef.current()
    // "Focus" on a card: tie the block to it and start.
    const on = (e: Event) => {
      const card = (e as CustomEvent<{ id: string; title: string }>).detail, cur = tRef.current
      const p = getState().prefs
      askNotifyOnce(); readyTimer(); feel('wind')
      if (cur.endAt && cur.mode === 'focus' && cur.card && cur.card.id !== card.id) askNext(cur.card.id)
      if (cur.endAt && cur.mode === 'focus') set({ ...cur, card })
      else set({ mode: 'focus', endAt: Date.now() + p.focusMin * MIN, left: p.focusMin * MIN, planned: p.focusMin * MIN, card })
    }
    addEventListener('desk:timer-toggle', f); addEventListener('desk:focus-on', on)
    return () => { removeEventListener('desk:timer-toggle', f); removeEventListener('desk:focus-on', on) }
  }, [])
  // Scroll over the time to nudge it by a minute (only before it starts).
  const nudgeRef = useRef(nudge); nudgeRef.current = nudge
  useEffect(() => {
    const el = tm.current
    if (!el) return
    const w = (e: WheelEvent) => { if (tRef.current.endAt) return; e.preventDefault(); nudgeRef.current(e.deltaY < 0 ? 1 : -1) }
    el.addEventListener('wheel', w, { passive: false })
    return () => el.removeEventListener('wheel', w)
  }, [])
  // Place the sheet above the dock, right-aligned to it, never past the window's edge.
  useLayoutEffect(() => {
    if (!open) return
    const dock = root.current?.closest('.dock')?.getBoundingClientRect() ?? root.current!.getBoundingClientRect()
    const w = Math.min(300, innerWidth - 24)
    setAt({ left: Math.min(Math.max(12, dock.right - w), innerWidth - w - 12), bottom: innerHeight - dock.top + 12 })
  }, [open])
  useEffect(() => {
    if (!open) return
    const off = (e: PointerEvent) => { const n = e.target as Node; if (!root.current?.contains(n) && !sheet.current?.contains(n)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    addEventListener('pointerdown', off, true); addEventListener('keydown', esc, true)
    return () => { removeEventListener('pointerdown', off, true); removeEventListener('keydown', esc, true) }
  }, [open])

  // Session dots: one per block in the current cycle of four.
  const dots = every || 4
  const inCycle = sessions.length ? ((sessions.length - 1) % dots) + 1 : 0
  return (
    <div className="timer" ref={root} role="group" aria-label="Focus timer" onPointerEnter={readyTimer} onFocus={readyTimer}>
      <button className="ring-btn" aria-label="Timer settings" onClick={() => { setOpen(!open); feel('tap') }}><svg className="ring" viewBox="0 0 30 30" aria-hidden="true">
        <circle cx="15" cy="15" r="12" fill="none" stroke="currentColor" strokeOpacity=".2" strokeWidth="3" />
        <circle cx="15" cy="15" r="12" fill="none" stroke={t.mode === 'focus' ? 'var(--butter)' : 'var(--sage)'} strokeWidth="3" strokeLinecap="round"
          strokeDasharray="75.4" strokeDashoffset={(75.4 * (1 - frac)).toFixed(2)} transform="rotate(-90 15 15)" />
      </svg></button>
      <button ref={tm} className="tm num" aria-expanded={open} aria-label={`${t.mode === 'focus' ? 'Focus' : 'Break'} ${fmt(left)}. Adjust`} onClick={() => { setOpen(!open); feel('tap') }}>{fmt(left)}</button>
      {(running || left < total) && <button className="icon" onClick={reset} aria-label="Reset timer"><Icon n="reset" s={16} /></button>}
      <button className="icon" onClick={toggle} aria-label={running ? 'Pause' : 'Start'}><Icon n={running ? 'pause' : 'play'} s={16} /></button>

      {open && createPortal(
        <div ref={sheet} className="tsheet" role="dialog" aria-label="Timer" style={at ? { left: at.left, bottom: at.bottom } : { visibility: 'hidden' }}>
          <div className="ts-seg" role="radiogroup" aria-label="Mode">
            {(['focus', 'break'] as Mode[]).map(m => (
              <button key={m} role="radio" aria-checked={t.mode === m} className={t.mode === m ? 'on' : ''} disabled={running}
                onClick={() => { const len = (m === 'focus' ? prefs.focusMin : prefs.breakMin) * MIN; set({ ...t, mode: m, left: len, planned: len }) }}>{m === 'focus' ? 'Focus' : 'Break'}</button>
            ))}
          </div>
          <div className="ts-time">
            <button className="ts-step" onClick={() => nudge(-5)} aria-label="5 minutes less" disabled={running}>−</button>
            <Dial minutes={left / MIN} running={running} set={m => { if (!running) set({ ...t, left: m * MIN, planned: m * MIN }) }}><span className={'num' + (running ? ' live' : '')}>{fmt(left)}</span></Dial>
            <button className="ts-step" onClick={() => nudge(5)} aria-label="5 minutes more">+</button>
          </div>
          {t.card && <div className="ts-on"><span>On</span><b>{t.card.title}</b><button aria-label="Unlink card" onClick={() => set({ ...t, card: null })}><Icon n="x" s={13} /></button></div>}
          <div className="ts-row"><span>Focus</span><div className="ts-chips">{FOCUS.map(m => <button key={m} className={prefs.focusMin === m ? 'on' : ''} onClick={() => pick('focus', m)}>{m}</button>)}</div></div>
          <div className="ts-row"><span>Break</span><div className="ts-chips">{BREAK.map(m => <button key={m} className={prefs.breakMin === m ? 'on' : ''} onClick={() => pick('break', m)}>{m}</button>)}</div></div>
          <label className="ts-toggle"><span>Longer break every 4th<small>{longMin} min</small></span><input type="checkbox" role="switch" {...SWITCH} checked={every > 0} onChange={e => setPref('longEvery', e.target.checked ? 4 : 0)} /></label>
          <label className="ts-toggle"><span>Start next block automatically</span><input type="checkbox" role="switch" {...SWITCH} checked={auto} onChange={e => setPref('autoNext', e.target.checked)} /></label>
          <div className="ts-today">
            <span className="ts-dots" aria-label={`${sessions.length} sessions today`}>{Array.from({ length: dots }, (_, i) => <i key={i} className={i < inCycle ? 'on' : ''} />)}</span>
            <span>{sessions.length ? `${sessions.length} ${sessions.length === 1 ? 'session' : 'sessions'} · ${todayMin} min today` : 'No sessions yet today'}</span>
          </div>
          <div className="ts-actions">
            {running && t.mode === 'focus' && <button className="un-btn" onClick={finishEarly}>Finish early</button>}
            <button className="un-btn primary" onClick={() => { toggle(); if (!running) setOpen(false) }}><Icon n={running ? 'pause' : 'play'} s={14} />{running ? 'Pause' : 'Start'}</button>
          </div>
        </div>, document.body,
      )}
    </div>
  )
}

/**
 * A kitchen timer's dial (docs/design-plan.md §8): turn it to set, sixty minutes to a turn, a detent and a soft tap
 * every five. While it runs, it only shows what's left. Arrow keys turn it too.
 */
function Dial({ minutes, running, set, children }: { minutes: number; running: boolean; set: (m: number) => void; children: React.ReactNode }) {
  const ref = useRef<SVGSVGElement>(null), last = useRef(Math.round(minutes))
  const at = (e: { clientX: number; clientY: number }) => {
    const r = ref.current!.getBoundingClientRect(), a = Math.atan2(e.clientX - (r.left + r.width / 2), -(e.clientY - (r.top + r.height / 2)))
    const m = Math.max(5, Math.round(((a + 2 * Math.PI) % (2 * Math.PI)) / (2 * Math.PI) * 12) * 5 || 60)
    if (m !== last.current) { last.current = m; feel('detent', { rate: 0.92 + m / 60 * 0.22 }); set(m) } // the spring tightens as it winds
  }
  const shown = Math.min(60, minutes), angle = Math.min(359.9, shown / 60 * 360)
  return (
    <div className="dial">
      <svg ref={ref} viewBox="0 0 120 120" role="slider" tabIndex={running ? -1 : 0} aria-label="Turn to set the time" aria-valuemin={5} aria-valuemax={60} aria-valuenow={Math.round(shown)} aria-valuetext={`${Math.round(minutes)} minutes`} aria-disabled={running}
        onPointerDown={e => { if (running) return; e.currentTarget.setPointerCapture(e.pointerId); at(e) }} onPointerMove={e => { if (!running && e.buttons) at(e) }}
        onKeyDown={e => { if (running) return; const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 5 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -5 : 0; if (d) { e.preventDefault(); const m = Math.min(60, Math.max(5, Math.round(minutes / 5) * 5 + d)); last.current = m; feel('tap'); set(m) } }}>
        <circle cx="60" cy="60" r="52" className="dial-face" />
        {Array.from({ length: 12 }, (_, i) => <line key={i} x1="60" y1={i % 3 ? 12 : 10} x2="60" y2="17" transform={`rotate(${i * 30} 60 60)`} className={'dial-tick' + (i * 5 < shown ? ' on' : '')} />)}
        <path d={`M60 60 L60 8 A52 52 0 ${angle > 180 ? 1 : 0} 1 ${60 + 52 * Math.sin(angle * Math.PI / 180)} ${60 - 52 * Math.cos(angle * Math.PI / 180)} Z`} className="dial-wedge" />
        <g transform={`rotate(${angle} 60 60)`} className="dial-knob"><circle cx="60" cy="12" r="6" /></g>
      </svg>
      <span className="dial-time">{children}</span>
    </div>
  )
}
