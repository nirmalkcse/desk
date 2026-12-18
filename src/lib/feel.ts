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
import { play, prepare } from './sound'

export type Feel = 'tap' | 'success' | 'drop' | 'warn' | 'heavy' | 'chime' | 'peel' | 'stick' | 'pen' | 'lamp' | 'detent' | 'wind' | 'brake' | 'unwind'
type Class = 'selection' | 'light' | 'medium' | 'success' | 'warning' | 'error'
const CLASS: Record<Feel, Class> = { tap: 'selection', pen: 'selection', detent: 'selection', wind: 'medium', brake: 'light', unwind: 'light', drop: 'light', stick: 'light', peel: 'light', heavy: 'medium', lamp: 'medium', success: 'success', chime: 'success', warn: 'warning' }
const PATTERN: Record<Class, number | number[]> = { selection: 8, light: 12, medium: 24, success: [10, 40, 16], warning: [20, 60, 20], error: [30, 50, 30, 50, 30] }
const canVibrate = typeof navigator !== 'undefined' && 'vibrate' in navigator

/*
 * Sound: real recordings from Desk's world (src/lib/sound.ts), not synthesised. A wooden key for a choice, two soft
 * felt-piano notes for "it worked" (or a fine glass, or a porcelain cup), a card laid on a desk, a paper note pressed and peeled, a felt-tip
 * stroke, two blocks meeting, two muted knocks on felt for "look again", the lamp's switch, a piano note when time's up.
 */
const CUE: Record<Feel, string> = { detent: 'timer-detent', wind: 'timer-start', brake: 'timer-pause', unwind: 'timer-reset', tap: 'tap', success: 'success', drop: 'drop', warn: 'warn', heavy: 'heavy', chime: 'chime', peel: 'peel', stick: 'stick', pen: 'pen', lamp: 'lamp-on' }
export type Chime = 'piano' | 'clock' | 'bell' | 'porcelain'
export const CHIMES: Record<Chime, { name: string; says: string }> = {
  piano: { name: 'Piano', says: 'One soft note, let ring' },
  clock: { name: 'Clock', says: 'An old clock’s deepest strike' },
  bell: { name: 'Bell', says: 'A small hand bell, held lightly' },
  porcelain: { name: 'Porcelain', says: 'A bowl struck twice with felt' },
}
export const chimeNow = (): Chime => { try { const c = localStorage.getItem('desk:chime'); return c === 'bell' || c === 'porcelain' || c === 'clock' ? c : 'piano' } catch { return 'piano' } }
export const setChime = (c: Chime) => { try { localStorage.setItem('desk:chime', c) } catch { /* private */ } }
export const chimeCue = (c = chimeNow()) => c === 'piano' ? 'chime' : `chime-${c}`

/** "It worked": three ways to hear it. */
export type Done = 'piano' | 'crystal' | 'porcelain'
export const DONES: Record<Done, { name: string; says: string }> = {
  piano: { name: 'Felt piano', says: 'Two soft notes, rising' },
  crystal: { name: 'Crystal', says: 'A fine glass, touched' },
  porcelain: { name: 'Porcelain', says: 'A wooden seat, a cup answers' },
}
export const doneNow = (): Done => { try { const c = localStorage.getItem('desk:done'); return c === 'crystal' || c === 'porcelain' ? c : 'piano' } catch { return 'piano' } }
export const setDone = (c: Done) => { try { localStorage.setItem('desk:done', c) } catch { /* private */ } if (c !== 'piano') prepare('more') }
export const doneCue = (c = doneNow()) => c === 'piano' ? 'success' : `success-${c}`

/**
 * The focus timer's last minute: a clock's ticks, quickening toward the bell, scheduled on the audio clock so they
 * keep time even in a hidden tab. `endAt` is when the block ends; a break hears only its last twenty seconds, softer.
 * Returns the stop (pause, reset, a change of length).
 */
export function countdown(endAt: number, mode: 'focus' | 'break', at?: Element | null): () => void {
  if (!getState().prefs.sound) return () => {}
  const left = (endAt - Date.now()) / 1000, from = mode === 'focus' ? 60 : 20
  if (left < 1) return () => {}
  const offset = 60 - Math.min(left, from), delay = Math.max(0, left - from)
  return play('countdown', { offset, delay, keep: true, at, db: mode === 'focus' ? 0 : -3 })
}

/** Loads the interface sounds ahead of their first use (when Sound is turned on, or on the first touch if it is). */
export function readyTimer() { prepare('timer'); if (chimeNow() !== 'piano') prepare('more') }
export function readySound() { prepare('ui'); if (chimeNow() !== 'piano' || doneNow() !== 'piano') prepare('more') }

export interface FeelOpts {
  /** Where it happened, so it's heard from there. Default: the last press. */
  at?: Element | { x: number; y: number } | null
  /** For the lamp: switched on (light) or off (dark). */
  on?: boolean
  /** A little higher or lower (the timer's ratchet rises as its spring winds). */
  rate?: number
  /** Level change, dB. */
  db?: number
}

export function feel(kind: Feel, o: FeelOpts = {}) {
  if (getState().prefs.haptics !== false) {
    try {
      if (canVibrate) navigator.vibrate(PATTERN[CLASS[kind]])
    } catch { /* blocked */ }
  }
  if (getState().prefs.sound) {
    const cue = kind === 'lamp' ? (o.on === false ? 'lamp-off' : 'lamp-on') : kind === 'chime' ? chimeCue() : kind === 'success' ? doneCue() : CUE[kind]
    play(cue, { at: o.at, rate: o.rate, db: o.db })
  }
}

/** A one-shot visual pulse on an element (the eye's half of the feedback). */
export function pulse(el: Element | null | undefined, cls = 'bloom') {
  if (!el || matchMedia('(prefers-reduced-motion: reduce)').matches) return
  el.classList.remove(cls); void (el as HTMLElement).offsetWidth; el.classList.add(cls)
  setTimeout(() => el.classList.remove(cls), 700)
}

/** Spread on a checkbox that acts at once: Safari draws its native switch, which gives a real haptic on iPhone. */
export const SWITCH = { switch: '' } as Record<string, string>
