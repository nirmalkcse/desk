import { useSyncExternalStore } from 'react'
import type { ID } from '../lib/types'

/** Screen-only state that is never saved: what's open right now. */
export interface UI {
  card: ID | null
  /** The open card is animating back to its place on the board. */
  cardClosing: boolean
  cmd: boolean
  keys: boolean
  side: boolean
  ai: null | 'standup' | 'weekly' | 'ask'
  askQ: string
  io: boolean
  account: boolean
  share: string | null
  toasts: { id: number; text: string; undo?: () => void; label?: string; ms: number; bye?: boolean }[]
}

let ui: UI = { card: null, cardClosing: false, cmd: false, keys: false, side: false, ai: null, askQ: '', io: false, account: false, share: null, toasts: [] }
const subs = new Set<() => void>()
export const setUI = (p: Partial<UI>) => { ui = { ...ui, ...p }; subs.forEach(f => f()) }
export const getUI = () => ui
export const useUI = () => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, getUI, getUI)

/** Close the open card with its put-back animation (the card component finishes the close). */
export const closeCard = () => { if (ui.card && !ui.cardClosing) setUI({ cardClosing: true }) }

let tid = 0
export function toast(text: string, undo?: () => void, ms = 6000, label?: string) {
  const id = ++tid
  const list = [...ui.toasts, { id, text, undo, label, ms }].slice(-3)
  setUI({ toasts: list })
  setTimeout(() => dismiss(id), ms)
}
export function dismiss(id: number) {
  if (!ui.toasts.some(t => t.id === id)) return
  setUI({ toasts: ui.toasts.map(t => (t.id === id ? { ...t, bye: true } : t)) })
  setTimeout(() => setUI({ toasts: ui.toasts.filter(t => t.id !== id) }), 180)
}

// ---- sound: tiny synthesized cues, off by default ----
let ctx: AudioContext | null = null
function tone(freqs: number[], dur: number, gain: number, type: OscillatorType = 'sine') {
  try {
    ctx ??= new AudioContext()
    const t = ctx.currentTime
    freqs.forEach((f, i) => {
      const o = ctx!.createOscillator(), g = ctx!.createGain()
      o.type = type
      o.frequency.setValueAtTime(f, t + i * dur * 0.6)
      g.gain.setValueAtTime(0, t + i * dur * 0.6)
      g.gain.linearRampToValueAtTime(gain, t + i * dur * 0.6 + 0.005)
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * dur * 0.6 + dur)
      o.connect(g).connect(ctx!.destination)
      o.start(t + i * dur * 0.6); o.stop(t + i * dur * 0.6 + dur + 0.02)
    })
  } catch { /* audio unavailable */ }
}
export const sounds = {
  tick: () => tone([1650], 0.06, 0.035, 'triangle'),
  chime: () => tone([660, 880], 0.5, 0.05),
  dunk: () => tone([220], 0.12, 0.04, 'triangle'),
}
