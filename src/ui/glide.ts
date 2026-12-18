/*
 * Finish something in a list and you see where it goes. The row you ticked waits a beat, so the tick
 * registers, then lifts and travels to its new place while the others close up behind it. It's lit
 * for a moment where it lands. Untick it, or undo, and it travels back.
 */
import { useLayoutEffect, useRef, type RefObject } from 'react'

const BEAT = 280
/** Pure: how long a journey takes. Further is longer, but never a wait. */
export const journey = (px: number) => Math.round(Math.min(1500, 620 + Math.abs(px) * 0.95))

/** Where something sits in the box, ignoring any movement in progress. */
const placeOf = (el: HTMLElement, box: HTMLElement) => { let y = 0, e: HTMLElement | null = el; while (e && e !== box) { y += e.offsetTop; e = e.offsetParent as HTMLElement | null } return y }
const drift = (el: HTMLElement) => parseFloat(getComputedStyle(el).translate.split(' ')[1] ?? '0') || 0

/** Rows are marked data-card-id; headings that should move with them, data-glide. `isDone` says which cards are finished. */
export function useGlide(box: RefObject<HTMLElement | null>, isDone: (id: string) => boolean) {
  const was = useRef<{ at: Map<string, number>; done: Map<string, boolean> } | null>(null)
  useLayoutEffect(() => {
    const root = box.current
    if (!root) return
    const els = [...root.querySelectorAll<HTMLElement>('[data-card-id],[data-glide]')], keyOf = (e: HTMLElement) => e.dataset.cardId ?? `#${e.dataset.glide}`
    const at = new Map(els.map(e => [keyOf(e), placeOf(e, root)])), old = was.current
    const done = new Map([...at.keys()].map(k => [k, isDone(k)])); was.current = { at, done }
    if (!old || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const moved = new Set([...at.keys()].filter(k => old.at.has(k) && old.done.get(k) !== done.get(k)))
    if (!moved.size) {
      // Something left (archived, deleted, swiped away): the rows below close the gap with a spring, no wait.
      if (![...old.at.keys()].some(k => !at.has(k))) return
      const ease = getComputedStyle(document.documentElement).getPropertyValue('--spring-smooth').trim() || 'cubic-bezier(.22,1,.36,1)'
      for (const el of els) {
        const from = old.at.get(keyOf(el)); if (from === undefined) continue
        const dy = from - at.get(keyOf(el))! + drift(el)
        if (Math.abs(dy) >= 1) el.animate([{ translate: `0 ${dy}px` }, { translate: '0 0' }], { id: 'glide', duration: 480, easing: ease })
      }
      return
    }
    for (const el of els) {
      const k = keyOf(el), from = old.at.get(k)
      if (from === undefined) { if (el.dataset.glide) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400, delay: BEAT, fill: 'backwards' }); continue }
      const dy = from - at.get(k)! + drift(el)
      el.getAnimations().forEach(a => { if (a.id === 'glide') a.cancel() })
      if (Math.abs(dy) < 1) continue
      if (!moved.has(k)) { el.animate([{ translate: `0 ${dy}px` }, { translate: '0 0' }], { id: 'glide', duration: 680, delay: BEAT + 60, easing: 'cubic-bezier(.45,0,.15,1)', fill: 'backwards' }); continue }
      el.classList.add('gliding')
      const t = journey(dy), a = el.animate([
        { translate: `0 ${dy}px`, scale: '1' }, { translate: `0 ${dy}px`, scale: '1.012', offset: 0.1, easing: 'cubic-bezier(.5,0,.18,1)' }, { translate: '0 0', scale: '1.012', offset: 0.9 }, { translate: '0 0', scale: '1' },
      ], { id: 'glide', duration: t, delay: BEAT, fill: 'backwards' })
      a.finished.then(() => { el.classList.replace('gliding', 'landed'); setTimeout(() => el.classList.remove('landed'), 1300) }, () => el.classList.remove('gliding'))
    }
  })
}
