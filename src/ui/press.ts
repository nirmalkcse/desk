/**
 * One press for every control (docs/design-plan.md §6.1): it sinks on the way down, within a frame,
 * and springs back on release. Sized by the control: small ones sink a little more, large surfaces barely.
 * Uses the independent `scale` property, so it never fights a control's own transform or transition.
 */
import { reducedMotion } from '../lib/physics'

const PRESSABLE = 'button, [role=button], [role=tab], [role=switch], [role=menuitem], a.btn, summary'
/** Controls that press in their own way (a tilt, a child that sinks, a bevel, an arrow nudge). */
const OWN = '.card, .rk, .lamp-key, .un-btn, .mu-b, [data-press=own]'

let held: { el: HTMLElement; a: Animation; x: number; y: number } | null = null
const css = (name: string, fallback: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback

function down(e: PointerEvent) {
  if (e.button > 0 || reducedMotion()) return
  const el = (e.target as Element | null)?.closest<HTMLElement>(PRESSABLE)
  if (!el || el.closest(OWN) || el.matches(':disabled, [aria-disabled=true]')) return
  const r = el.getBoundingClientRect(), s = r.width * r.height > 40_000 ? 0.985 : Math.max(r.width, r.height) <= 44 ? 0.94 : 0.97
  release()
  held = { el, x: e.clientX, y: e.clientY, a: el.animate([{ scale: '1' }, { scale: String(s) }], { duration: 90, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'forwards' }) }
}

function release() {
  if (!held) return
  const { el, a } = held; held = null
  const now = getComputedStyle(el).scale
  a.cancel()
  el.animate([{ scale: now === 'none' ? '1' : now }, { scale: '1' }], { duration: parseFloat(css('--spring-snappy-dur', '700')) * 0.6, easing: css('--spring-snappy', 'ease-out') })
}

/** A press that turns into a scroll or a drag lets go. */
function move(e: PointerEvent) { if (held && Math.hypot(e.clientX - held.x, e.clientY - held.y) > 10) release() }

export function installPress() {
  addEventListener('pointerdown', down, { passive: true, capture: true })
  addEventListener('pointerup', release, { passive: true, capture: true })
  addEventListener('pointercancel', release, { passive: true, capture: true })
  addEventListener('pointermove', move, { passive: true, capture: true })
  addEventListener('dragstart', release, { capture: true })
  addEventListener('blur', release)
}
