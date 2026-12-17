/**
 * Everything opens from where you touched it: any dialog that appears springs out of
 * the button that opened it (or rises gently if it came from the keyboard).
 */
export function growDialogsFromTouch(root: HTMLElement) {
  let from: DOMRect | null = null
  const down = (e: PointerEvent) => {
    const el = (e.target as Element | null)?.closest('button, a, [role=button], [data-card-id], .card, .row')
    from = el ? el.getBoundingClientRect() : null
  }
  addEventListener('pointerdown', down, true)
  addEventListener('keydown', () => { from = null }, true)
  const mo = new MutationObserver(muts => {
    for (const m of muts) m.addedNodes.forEach(n => {
      if (!(n instanceof HTMLElement) || !n.classList.contains('overlay')) return
      const d = n.querySelector<HTMLElement>(':scope > .dialog, :scope > .cmd')
      if (!d) return
      n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' })
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
      const to = d.getBoundingClientRect()
      if (from && from.width) {
        const dx = from.left + from.width / 2 - (to.left + to.width / 2), dy = from.top + from.height / 2 - (to.top + to.height / 2)
        d.animate([{ transform: `translate(${dx}px, ${dy}px) scale(.35)`, opacity: 0 }, { opacity: 1, offset: 0.45 }, { transform: 'none', opacity: 1 }],
          { duration: 380, easing: 'cubic-bezier(.2,.9,.22,1)' })
      } else {
        d.animate([{ transform: 'translateY(10px) scale(.98)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 220, easing: 'cubic-bezier(.23,1,.32,1)' })
      }
      from = null
    })
  })
  mo.observe(root, { childList: true, subtree: true })
}
