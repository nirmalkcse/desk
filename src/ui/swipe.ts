/**
 * Swipe a row on a touch screen (docs/design-plan.md §6, "Swipe actions"): it follows the finger 1:1, shows
 * what letting go will do underneath, and commits from where the swipe was *heading*, not where it stopped.
 * Vertical scrolling stays native (touch-action: pan-y on the row). Mice never swipe; long-press and the
 * row's own buttons stay the visible way to do the same things.
 */
import { animate, projectedProgress, SPRINGS, VelocityTracker } from '../lib/physics'

export interface Swipes { right?: () => void; left?: () => void }

export function swipeRow(e: React.PointerEvent<HTMLElement>, go: Swipes) {
  if (e.pointerType !== 'touch') return
  const row = e.currentTarget, wrap = row.parentElement, x0 = e.clientX, y0 = e.clientY, v = new VelocityTracker()
  let dx = 0, on = false, off = false
  const show = (x: number) => {
    row.style.transform = x ? `translateX(${x}px)` : ''
    wrap?.style.setProperty('--sw', String(Math.min(1, Math.abs(x) / 96)))
    wrap?.setAttribute('data-sw', x > 0 ? 'right' : x < 0 ? 'left' : '')
  }
  const move = (m: PointerEvent) => {
    const x = m.clientX - x0, y = m.clientY - y0
    if (off) return
    if (!on) {
      if (Math.abs(y) > 10 && Math.abs(y) > Math.abs(x)) { off = true; return } // it's a scroll
      if (Math.abs(x) < 10) return
      on = true; row.setPointerCapture?.(m.pointerId); row.classList.add('swiping')
    }
    dx = (x > 0 && !go.right) || (x < 0 && !go.left) ? x * 0.15 : x // no action that way: it barely gives
    v.add(dx, m.timeStamp); show(dx)
  }
  const up = (u: PointerEvent) => {
    removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up)
    if (!on) return
    row.classList.remove('swiping')
    const w = row.getBoundingClientRect().width, speed = v.velocity(u.timeStamp), p = projectedProgress(dx, speed, w * 0.5)
    const act = p > 0.5 && dx > 0 ? go.right : p < -0.5 && dx < 0 ? go.left : undefined
    // Swallow the click this touch would otherwise send, so the card doesn't also open.
    const quiet = new AbortController(); setTimeout(() => quiet.abort(), 400)
    addEventListener('click', ev => { ev.stopPropagation(); ev.preventDefault() }, { capture: true, once: true, signal: quiet.signal })
    if (act && dx < 0) {
      animate({ from: dx, to: -w, velocity: speed, spring: SPRINGS.swift, onUpdate: show, onComplete: act })
    } else {
      animate({ from: dx, to: 0, velocity: speed, spring: SPRINGS.release, onUpdate: show })
      act?.()
    }
  }
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up)
}
