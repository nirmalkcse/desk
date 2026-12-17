/**
 * Paper that answers the pointer: cards and notes tilt a few degrees toward the cursor,
 * and a soft highlight follows it, like light on a real sheet. One delegated listener,
 * CSS variables only (transform + a gradient), off for touch, pens and reduced motion.
 */
export function enableTilt() {
  if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  let el: HTMLElement | null = null, raf = 0, x = 0, y = 0
  const reset = (t: HTMLElement) => { t.style.removeProperty('--rx'); t.style.removeProperty('--ry'); t.classList.remove('tilting') }
  const frame = () => {
    raf = 0
    if (!el) return
    const r = el.getBoundingClientRect()
    const px = (x - r.left) / r.width, py = (y - r.top) / r.height
    const max = el.classList.contains('note') ? 7 : 3.5
    el.style.setProperty('--ry', `${((px - 0.5) * max * 2).toFixed(2)}deg`)
    el.style.setProperty('--rx', `${((0.5 - py) * max * 2).toFixed(2)}deg`)
    el.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`)
    el.style.setProperty('--my', `${(py * 100).toFixed(1)}%`)
  }
  addEventListener('pointermove', e => {
    const t = (e.target as Element | null)?.closest<HTMLElement>('.card:not(.ghost):not(.lifting)')
    if (t !== el) { if (el) reset(el); el = t ?? null; el?.classList.add('tilting') }
    if (!el || e.buttons) return
    x = e.clientX; y = e.clientY
    if (!raf) raf = requestAnimationFrame(frame)
  }, { passive: true })
  addEventListener('pointerdown', () => { if (el) reset(el) }, true)
  document.addEventListener('pointerleave', () => { if (el) reset(el); el = null })
}
