/*
 * Sensory feedback in one place. Every action gets a visual response in the same frame;
 * haptics and sound are layered on top, never alone (they confirm what the eye already sees).
 *  - Android browsers: the Vibration API.
 *  - iPhone Safari: the native switch control's haptic (works on iOS 17.4 to 26.4; reportedly
 *    blocked in 26.5), triggered only from a real tap. A bonus, not a dependency.
 *  - Desktop: no web haptics exist; sound (off by default) and motion carry it.
 */
import { getState } from './store'

export type Feel = 'tap' | 'success' | 'drop' | 'warn' | 'heavy' | 'chime'

const PATTERN: Record<Feel, number | number[]> = { tap: 8, success: [10, 40, 18], drop: 12, warn: [22, 50, 22], heavy: 28, chime: [14, 80, 14] }
const canVibrate = typeof navigator !== 'undefined' && 'vibrate' in navigator
const isIOS = typeof navigator !== 'undefined' && /iP(hone|ad|od)/.test(navigator.userAgent)

let iosLabel: HTMLLabelElement | null = null
function iosTick() {
  if (!iosLabel) {
    iosLabel = document.createElement('label')
    iosLabel.setAttribute('aria-hidden', 'true')
    iosLabel.style.cssText = 'position:fixed;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none'
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.setAttribute('switch', '')
    input.tabIndex = -1
    iosLabel.appendChild(input)
    document.body.appendChild(iosLabel)
  }
  iosLabel.click()
}

let ctx: AudioContext | null = null
function tone(freqs: number[], dur: number, gain: number, type: OscillatorType = 'sine') {
  try {
    ctx ??= new AudioContext()
    const t = ctx.currentTime
    freqs.forEach((f, i) => {
      const o = ctx!.createOscillator(), g = ctx!.createGain(), at = t + i * dur * 0.6
      o.type = type; o.frequency.setValueAtTime(f, at)
      g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(gain, at + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, at + dur)
      o.connect(g).connect(ctx!.destination); o.start(at); o.stop(at + dur + 0.02)
    })
  } catch { /* no audio */ }
}
const SOUND: Partial<Record<Feel, () => void>> = {
  success: () => tone([1650, 2200], 0.06, 0.03, 'triangle'),
  drop: () => tone([520], 0.05, 0.025, 'triangle'),
  warn: () => tone([220], 0.12, 0.04, 'triangle'),
  heavy: () => tone([160], 0.09, 0.05, 'triangle'),
  chime: () => tone([660, 880], 0.5, 0.05),
}

export function feel(kind: Feel) {
  if (getState().prefs.haptics !== false) {
    try {
      if (canVibrate && !isIOS) navigator.vibrate(PATTERN[kind])
      else if (isIOS) iosTick()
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
