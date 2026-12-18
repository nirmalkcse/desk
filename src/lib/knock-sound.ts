/**
 * Desk's knocks: real recordings (src/lib/sound.ts). A tap for something addressed to you; for a call, two knuckle
 * knocks on a wooden door, a little to your left, then the same tap. Drop by default: a single drop of water into a
 * porcelain bowl, and the bowl answering. On unless turned off in your profile; the tone is chosen there too.
 */
import { play, prepare, wake } from './sound'
import { getState } from './store'
import { readySound } from './feel'

export type ToneId = 'drop' | 'porcelain' | 'brass'
export const TONES: Record<ToneId, { name: string; says: string }> = {
  drop: { name: 'Drop', says: 'A drop of water into a porcelain bowl' },
  porcelain: { name: 'Porcelain', says: 'A felt mallet on a small porcelain bowl' },
  brass: { name: 'Brass', says: 'The same mallet on a brass cup, lower and warmer' },
}

const KEY_ON = 'desk:knock-sound', KEY_TONE = 'desk:tone'
export const DEFAULT_TONE: ToneId = 'drop' // chosen by ear, 18 Dec 2026
export const knockSoundOn = () => { try { return localStorage.getItem(KEY_ON) !== '0' } catch { return true } }
export const setKnockSound = (on: boolean) => { try { localStorage.setItem(KEY_ON, on ? '1' : '0') } catch { /* private */ } }
export const toneNow = (): ToneId => { try { const t = localStorage.getItem(KEY_TONE); return t === 'brass' || t === 'drop' || t === 'porcelain' ? t : DEFAULT_TONE } catch { return DEFAULT_TONE } }
export const setTone = (t: ToneId) => { try { localStorage.setItem(KEY_TONE, t) } catch { /* private */ } if (t !== 'drop') prepare('more') }

/**
 * Browsers only allow sound after someone has touched the page: every touch wakes the sound (Safari can suspend it
 * between), and the first one readies what this person will hear (the knocks; the interface sounds if Sound is on).
 */
export function readyKnockSound() {
  let first = true
  const go = () => {
    wake()
    if (!first) return
    first = false
    if (knockSoundOn()) { prepare('knock'); if (toneNow() !== 'drop') prepare('more') }
    if (getState().prefs.sound) readySound()
  }
  addEventListener('pointerdown', go, true); addEventListener('keydown', go, true)
}

const cue = (t: ToneId) => `knock-${t}`
/** One soft tap: something addressed to you. */
export function tap(t = toneNow(), force = false) { if (force || knockSoundOn()) play(cue(t), { az: 0 }) }
/** A call: knock, knock, then the tap, every 4 s, a little quieter each time, for up to 30 s or until stopped. */
export function ring(t = toneNow(), force = false, times = 8): () => void {
  if (!force && !knockSoundOn()) return () => {}
  let n = 0, timer = 0, stops: (() => void)[] = []
  const go = () => {
    const db = -2 * n
    stops = [play('knock-door', { db }), play(cue(t), { db, delay: 0.42, az: 0 })]
    n++; if (n < times) timer = window.setTimeout(go, 4000)
  }
  go(); return () => { clearTimeout(timer); stops.forEach(s => s()) }
}
