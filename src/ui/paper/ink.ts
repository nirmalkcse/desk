/*
 * What's written on a note, as a picture the live sheet can bend. The browser has already laid
 * the words out, so this reads where every line landed and writes it again in the same spot.
 */
/** A note's margins, in px. Same numbers as .note's padding; browsers disagree on how to report percentages. */
export const margins = (w: number) => `${w * 0.09}px ${w * 0.1}px ${w * 0.08}px`

export function inkOf(note: HTMLElement, scale: number): HTMLCanvasElement {
  const size = parseFloat(getComputedStyle(note).width), c = document.createElement('canvas')
  c.width = c.height = Math.round(size * scale)
  const g = c.getContext('2d')!
  g.scale(scale, scale)
  // Measure an untilted copy, so nothing needs un-rotating.
  const m = note.cloneNode(true) as HTMLElement
  m.removeAttribute('data-card-id'); m.removeAttribute('data-live'); m.classList.remove('placed')
  m.style.cssText += `;position:fixed;left:0;top:0;width:${size}px;height:${size}px;padding:${margins(size)};margin:0;transform:none;translate:none;animation:none;transition:none;visibility:hidden;pointer-events:none`
  note.parentElement!.append(m) // in the same place, so the same styles apply
  const O = m.getBoundingClientRect(), faint = (el: Element | null) => { let o = 1; for (let e = el; e && e !== m; e = e.parentElement) o *= Number(getComputedStyle(e).opacity); return o }
  try {
    const done = note.classList.contains('done')
    const words = document.createTreeWalker(m, NodeFilter.SHOW_TEXT), r = document.createRange()
    while (words.nextNode()) {
      const n = words.currentNode as Text, el = n.parentElement!, st = getComputedStyle(el), text = n.data
      if (!text.trim()) continue
      const box = el.closest('.t'), floor = box ? box.getBoundingClientRect().bottom - 2 : Infinity
      const lines: { s: string; x: number; y: number; h: number; end: number }[] = []
      let more = false, i = 0
      for (const ch of text) {
        r.setStart(n, i); r.setEnd(n, i + ch.length); i += ch.length
        const q = r.getClientRects()[0]
        if (!q) continue
        if (q.top + q.height / 2 > floor) { more = true; break }
        const last = lines[lines.length - 1]
        if (last && Math.abs(last.y - q.top) < q.height / 2) { last.s += ch; if (ch.trim()) last.end = q.right } else lines.push({ s: ch, x: q.left, y: q.top, h: q.height, end: q.right })
      }
      g.font = `${st.fontStyle} ${st.fontWeight} ${st.fontSize} ${st.fontFamily}`
      if ('letterSpacing' in g) g.letterSpacing = st.letterSpacing === 'normal' ? '0px' : st.letterSpacing
      g.fillStyle = st.color; g.globalAlpha = faint(el); g.textBaseline = 'alphabetic'
      // An empty box sits on the line the words are written on, which says exactly where that is.
      const dot = document.createElement('i'); dot.style.cssText = 'display:inline-block;width:0;height:0;margin:0;padding:0'
      n.before(dot); const up = lines.length ? dot.getBoundingClientRect().bottom - lines[0].y : 0; dot.remove()
      if (more && lines.length) { // cut short, the way the note shows it
        const l = lines[lines.length - 1], room = box!.getBoundingClientRect().right - l.x
        l.s = l.s.trimEnd(); while (l.s && g.measureText(l.s + '…').width > room) l.s = l.s.slice(0, -1)
        l.s += '…'; l.end = l.x + g.measureText(l.s).width
      }
      for (const l of lines) {
        g.fillText(l.s.trimEnd(), l.x - O.left, l.y - O.top + up)
        if (done && box) g.fillRect(l.x - O.left, l.y - O.top + l.h * 0.56 - 0.9, l.end - l.x, 1.8)
      }
    }
    const tick = m.querySelector('.check')
    if (tick) {
      const b = tick.getBoundingClientRect(), st = getComputedStyle(tick), w = parseFloat(st.borderTopWidth) || 1.6, x = b.left - O.left + b.width / 2, y = b.top - O.top + b.height / 2
      g.globalAlpha = faint(tick); g.strokeStyle = st.borderTopColor; g.lineWidth = w
      g.beginPath(); g.ellipse(x, y, (b.width - w) / 2, (b.height - w) / 2, 0, 0, 7); g.stroke()
      if (done) { g.save(); g.translate(x - 7, y - 7); g.scale(14 / 24, 14 / 24); g.lineWidth = 3; g.lineCap = g.lineJoin = 'round'; g.strokeStyle = st.borderTopColor; g.stroke(new Path2D('M5.5 12.5l4 4 9-9.5')); g.restore() }
    }
    m.querySelectorAll<HTMLElement>('.ix-labels i').forEach(d => {
      const b = d.getBoundingClientRect(), st = getComputedStyle(d)
      g.globalAlpha = faint(d); g.fillStyle = st.backgroundColor; if ('filter' in g) g.filter = st.filter
      g.beginPath(); g.arc(b.left - O.left + b.width / 2, b.top - O.top + b.height / 2, b.width / 2, 0, 7); g.fill(); if ('filter' in g) g.filter = 'none'
    })
  } finally { m.remove() }
  return c
}
