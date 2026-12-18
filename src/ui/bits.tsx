import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { parseQuick } from '../lib/parse'
import { addCard, findSpace, getState, undo } from '../lib/store'
import type { ID } from '../lib/types'
import { formatDue, formatTime } from '../lib/dates'
import { toast } from './ui'
import { feel, pulse } from '../lib/feel'

const P: Record<string, string> = {
  plus: 'M12 5v14M5 12h14',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-3.5-3.5',
  desk: 'M3 10h18M5 10v9M19 10v9M8 6h8l1 4H7z',
  inbox: 'M4 13l2.5-7h11L20 13v5H4zM4 13h5l1 2h4l1-2h5',
  book: 'M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h10',
  drawer: 'M4 5h16v5H4zM5 10v9h14v-9M10 14h4',
  board: 'M4 5h4v14H4zM10 5h4v9h-4zM16 5h4v11h-4z',
  list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  x: 'M6 6l12 12M18 6L6 18',
  cal: 'M5 6h14v14H5zM5 10h14M9 4v4M15 4v4',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  more: 'M6 12h.01M12 12h.01M18 12h.01',
  play: 'M8 5.5v13l11-6.5z',
  pause: 'M8 5v14M16 5v14',
  reset: 'M4 12a8 8 0 1 0 2.5-5.8M4 4v4h4',
  menu: 'M4 7h16M4 12h16M4 17h16',
  moon: 'M20 14.5A8 8 0 1 1 9.5 4 6.5 6.5 0 0 0 20 14.5z',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  archive: 'M4 5h16v4H4zM5 9v10h14V9M10 13h4',
  note: 'M6 4h9l4 4v12H6zM14 4v5h5M9 13h6M9 17h4',
  checks: 'M4 12l3 3 6-6M13 15l2 2 5-6',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
  sound: 'M5 10v4h3l5 4V6L8 10zM16 9a4 4 0 0 1 0 6',
  eye: 'M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  eyeoff: 'M9.900 5.800A9.800 9.800 0 0 1 12 5.500C18 5.500 21.500 12 21.500 12a17.300 17.300 0 0 1-2.600 3.500M6.600 6.700C3.900 8.400 2.500 12 2.500 12S6 18.500 12 18.500c1.800 0 3.300-.6 4.600-1.400M9.900 9.900a3 3 0 0 0 4.200 4.200M3 3l18 18',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.500 20a7.500 7.500 0 0 1 15 0',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l1.500 2h-15zM10 20.500a2.200 2.200 0 0 0 4 0',
  lock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3M12 15v2',
  plug: 'M9 3v5M15 3v5M6.500 8h11v3a5.500 5.500 0 0 1-11 0zM12 16.500V21',
  server: 'M4 5h16v6H4zM4 13h16v6H4zM8 8h.01M8 16h.01',
  keys: 'M3 7h18v10H3zM7 11h.01M11 11h.01M15 11h.01M8 14h8',
  space: 'M4 6h7v5H4zM13 6h7v12h-7zM4 13h7v5H4z',
  plane: 'M3 11l18-7-7 18-3-8z',
  mic: 'M12 14.5a3 3 0 0 0 3-3v-5a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3zM6 11.5a6 6 0 0 0 12 0M12 17.5V21',
  micoff: 'M9 7.5v4a3 3 0 0 0 4.6 2.5M15 10V6.5a3 3 0 0 0-5.6-1.5M6 11.5a6 6 0 0 0 9.6 4.8M18 11.5c0 .8-.2 1.600-.5 2.300M12 17.500V21M4 4l16 16',
  cam: 'M4 7h10.500v10H4zM14.500 11L20 7.800v8.400L14.500 13',
  camoff: 'M4 7h3M10.500 7h4v4L20 7.800v8.400l-3-1.700M14.500 14.500V17H4V7M4 4l16 16',
  screen: 'M4 5h16v11H4zM9 20h6M12 16v4M12 13V8.500M9.800 10.500L12 8.300l2.200 2.200',
  smile: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8.500 14a4.200 4.200 0 0 0 7 0M9 9.500h.01M15 9.500h.01',
  sliders: 'M4 8h9M17 8h3M15 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM4 16h3M11 16h9M9 18a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  hang: 'M3.500 14.500c-.6-1-.5-2.200.3-3C6 9.400 8.900 8.300 12 8.300s6 1.100 8.200 3.200c.8.800.9 2 .3 3l-.8 1.200c-.3.500-.9.700-1.500.5l-2.500-.8c-.5-.2-.9-.7-.9-1.200v-1.500a9.500 9.500 0 0 0-5.600 0v1.500c0 .5-.4 1-.9 1.200l-2.500.8c-.6.200-1.200 0-1.500-.5z',
  pip: 'M4 5h16v14H4zM12 12h5.500v4.500H12z',
  expand: 'M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5',
  mute: 'M5 10v4h3l5 4V6L8 10zM16.5 10l4 4M20.5 10l-4 4',
  out: 'M9 6H6v12h12v-3M13 5h6v6M19 5l-8 8',
  chat: 'M5 5h14v10H11l-4 4v-4H5z',
  clip: 'M20 11.5l-8.6 8.6a5.3 5.3 0 0 1-7.5-7.5l8.9-8.9a3.5 3.5 0 0 1 5 5l-8.9 8.8a1.8 1.8 0 0 1-2.5-2.5l8.2-8.1',
  undo: 'M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
}
export function Icon({ n, s = 18 }: { n: keyof typeof P | string; s?: number }) {
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[n]} />
    </svg>
  )
}

export const lab = (i: number) => `var(--l${i % 8})`
export const LABEL_NAMES = ['Oxblood', 'Cognac', 'Brass', 'Olive', 'Pine', 'Slate', 'Ink', 'Plum']

export function Check({ on, onToggle, label }: { on: boolean; onToggle: () => void; label: string }) {
  return (
    <button
      type="button" className={'check' + (on ? ' on' : '')} aria-pressed={on} aria-label={label}
      onPointerDown={e => e.stopPropagation()}
      onClick={e => { e.stopPropagation(); if (!on) { feel('success'); pulse(e.currentTarget) } else feel('tap'); onToggle() }}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 12.5l4 4 9-9.5" fill="none" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
  )
}

/** Shake an element "no", like the macOS password box. */
export function shake(el: HTMLElement | null) {
  if (!el) return
  el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake')
  el.addEventListener('animationend', () => el.classList.remove('shake'), { once: true })
  feel('warn')
}

export function useAutoGrow(ref: React.RefObject<HTMLTextAreaElement | null>, value: string) {
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = el.scrollHeight + 'px'
  }, [ref, value])
}

/** Add a card from plain language. Returns the new card id, or null if there was nothing to add. */
export function capture(text: string, spaceId: ID | null): ID | null {
  const p = parseQuick(text)
  const sp = p.space ? findSpace(getState(), p.space) : undefined
  const title = (p.space && !sp ? `${p.title} #${p.space}` : p.title).trim()
  if (!title) return null
  const id = addCard({ title, spaceId: sp ? sp.id : spaceId, due: p.due, time: p.time })
  if (sp && sp.id !== spaceId) toast(`Added to ${sp.name}`, undo)
  return id
}

/**
 * Plain-language capture: "Finance deck fri 5pm #case".
 * Understood parts show as chips under the field as you type.
 */
export function QuickAdd({ spaceId = null, placeholder, autoFocus, onAdded }: { spaceId?: ID | null; placeholder?: string; autoFocus?: boolean; onAdded?: (id: ID) => void }) {
  const [v, setV] = useState('')
  const ref = useRef<HTMLInputElement>(null)
  const p = parseQuick(v)
  const sp = p.space ? findSpace(getState(), p.space) : undefined
  useEffect(() => {
    const focus = () => ref.current?.focus()
    addEventListener('desk:quickadd', focus)
    return () => removeEventListener('desk:quickadd', focus)
  }, [])
  const submit = () => {
    const title = (p.space && !sp ? `${p.title} #${p.space}` : p.title).trim()
    if (!title) { shake(ref.current); return }
    const target = sp ? sp.id : spaceId
    const id = addCard({ title, spaceId: target, due: p.due, time: p.time })
    setV('')
    if (sp && sp.id !== spaceId) toast(`Added to ${sp.name}`, undo)
    onAdded?.(id)
  }
  return (
    <form onSubmit={e => { e.preventDefault(); submit() }}>
      <input
        ref={ref} className="input" value={v} autoFocus={autoFocus} aria-label="New card"
        placeholder={placeholder ?? 'Add a card… try “Read case notes fri 5pm #space”'}
        onChange={e => { setV(e.target.value); e.target.classList.remove('err') }}
        onKeyDown={e => { if (e.key === 'Escape') { setV(''); ref.current?.blur() } }}
      />
      <div className="chips live" aria-live="polite">
        {p.due && <span className="chip"><Icon n="cal" s={13} />{formatDue(p.due)}</span>}
        {p.time && <span className="chip"><Icon n="clock" s={13} />{formatTime(p.time)}</span>}
        {p.space && (sp ? <span className="chip"><Icon n="space" s={13} />{sp.name}</span> : <span className="chip miss">No space called “{p.space}”</span>)}
      </div>
    </form>
  )
}

/** Press and hold to confirm, instead of an “Are you sure?” dialog. */
export function HoldButton({ onDone, children, ms = 900 }: { onDone: () => void; children: ReactNode; ms?: number }) {
  const ref = useRef<HTMLButtonElement>(null)
  const st = useRef(0), raf = useRef(0)
  const set = (p: number, back = false) => {
    const el = ref.current
    if (!el) return
    el.classList.toggle('back', back)
    el.style.setProperty('--p', String(p))
  }
  const step = (t: number) => {
    const p = Math.min(1, (t - st.current) / ms)
    set(p)
    if (p < 1) raf.current = requestAnimationFrame(step)
    else { st.current = 0; set(0, true); feel('heavy'); onDone() }
  }
  const go = () => { st.current = performance.now(); raf.current = requestAnimationFrame(step) }
  const stop = () => { if (!st.current) return; cancelAnimationFrame(raf.current); st.current = 0; set(0, true) }
  return (
    <button
      ref={ref} type="button" className="btn hold" style={{ '--p': 0 } as CSSProperties}
      onPointerDown={go} onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop}
      onKeyDown={e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); go() } }}
      onKeyUp={stop}
    >
      <i />{children}
    </button>
  )
}

export function ago(t: number) {
  const s = Math.round((Date.now() - t) / 1000)
  if (s < 45) return 'just now'
  const m = Math.round(s / 60); if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60); if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24); return d === 1 ? 'yesterday' : `${d} days ago`
}

/** A number that rolls digit by digit when it changes, like an odometer; screen readers get the plain value. */
export function Roll({ v }: { v: number | string }) {
  const s = String(v), n = s.length
  return (
    <span className="roll"><span className="sr">{s}</span>
      <span aria-hidden="true">{[...s].map((ch, i) => /\d/.test(ch)
        ? <span key={n - i} className="roll-d"><span style={{ '--d': ch } as CSSProperties} /></span>
        : <span key={`${n - i}${ch}`} className="roll-ch" data-ch={ch} />)}</span>
    </span>
  )
}
