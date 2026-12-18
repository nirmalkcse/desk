/*
 * Sensory feedback in one place (docs/design-plan.md §6.2). Every action gets a visual response in the same
 * frame; haptics and sound are layered on top, never alone. Each kind belongs to one of six classes, so the
 * same kind of moment always feels the same:
 *   selection  a choice made (tap, a pen line)      light    something lands (drop, stick, peel)
 *   medium     something with weight (heavy, lamp)  success  it worked
 *   warning    look again                           error    it didn't (reserved)
 *  - Android: the Vibration API, one short pattern per class, only on the frame it happens.
 *  - iPhone: Safari has no vibration, and the hidden-switch trick was blocked in iOS 26.5, so Desk's real
 *    on/off settings are native switch inputs instead, which click when you flip them yourself.
 *  - Desktop: no web haptics; motion and sound (off until you turn it on) carry it.
 */
import { getState } from './store'

export type Feel = 'tap' | 'success' | 'drop' | 'warn' | 'heavy' | 'chime' | 'peel' | 'stick' | 'pen' | 'lamp'
type Class = 'selection' | 'light' | 'medium' | 'success' | 'warning' | 'error'
const CLASS: Record<Feel, Class> = { tap: 'selection', pen: 'selection', drop: 'light', stick: 'light', peel: 'light', heavy: 'medium', lamp: 'medium', success: 'success', chime: 'success', warn: 'warning' }
const PATTERN: Record<Class, number | number[]> = { selection: 8, light: 12, medium: 24, success: [10, 40, 16], warning: [20, 60, 20], error: [30, 50, 30, 50, 30] }
const canVibrate = typeof navigator !== 'undefined' && 'vibrate' in navigator

let ctx: AudioContext | null = null
/** Ambient on Safari: mixes with your music and respects the silent switch. */
function audio() { try { (navigator as Navigator & { audioSession?: { type: string } }).audioSession!.type = 'ambient' } catch { /* not Safari */ } return new AudioContext() }
function tone(freqs: number[], dur: number, gain: number, type: OscillatorType = 'sine') {
  try {
    ctx ??= audio()
    const t = ctx.currentTime
    freqs.forEach((f, i) => {
      const o = ctx!.createOscillator(), g = ctx!.createGain(), at = t + i * dur * 0.6
      o.type = type; o.frequency.setValueAtTime(f, at)
      g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(gain, at + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, at + dur)
      o.connect(g).connect(ctx!.destination); o.start(at); o.stop(at + dur + 0.02)
    })
  } catch { /* no audio */ }
}
/** Paper and pen are mostly noise: a hiss, shaped. `sweep` moves its colour from one pitch to another. */
function rustle(dur: number, gain: number, sweep: [number, number], rough = 0) {
  try {
    ctx ??= audio()
    const t = ctx.currentTime, n = Math.ceil(ctx.sampleRate * dur), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0)
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (rough ? 0.45 + 0.55 * Math.abs(Math.sin((i / ctx.sampleRate) * rough)) : 1)
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain()
    s.buffer = b; f.type = 'bandpass'; f.Q.value = 0.8
    f.frequency.setValueAtTime(sweep[0], t); f.frequency.exponentialRampToValueAtTime(sweep[1], t + dur)
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + dur * 0.15); g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
    s.connect(f).connect(g).connect(ctx.destination); s.start(t)
  } catch { /* no audio */ }
}
const SOUND: Partial<Record<Feel, () => void>> = {
  peel: () => rustle(0.2, 0.07, [1400, 5200], 190),
  stick: () => { rustle(0.07, 0.09, [2400, 700]); tone([150], 0.07, 0.04, 'sine') },
  lamp: () => { rustle(0.03, 0.12, [2600, 900]); setTimeout(() => rustle(0.02, 0.07, [1800, 800]), 70) },
  pen: () => rustle(0.42, 0.035, [3600, 4600], 46),
  success: () => tone([1650, 2200], 0.06, 0.03, 'triangle'),
  drop: () => tone([520], 0.05, 0.025, 'triangle'),
  warn: () => tone([220], 0.12, 0.04, 'triangle'),
  heavy: () => tone([160], 0.09, 0.05, 'triangle'),
  chime: () => tone([660, 880], 0.5, 0.05),
}

export function feel(kind: Feel) {
  if (getState().prefs.haptics !== false) {
    try {
      if (canVibrate) navigator.vibrate(PATTERN[CLASS[kind]])
    } catch { /* blocked */ }
  }
  if (getState().prefs.sound) SOUND[kind]?.()
}

/** A one-shot visual pulse on an element (the eye's half of the feedback). */
export function pulse(el: Element | null | undefined, cls = 'bloom') {
  if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  el.classList.remove(cls); void (el as HTMLElement).offsetWidth; el.classList.add(cls)
  setTimeout(() => el.classList.remove(cls), 700)
}

/** Spread on a checkbox that acts at once: Safari draws its native switch, which gives a real haptic on iPhone. */
export const SWITCH = { switch: '' } as Record<string, string>
