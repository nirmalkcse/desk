// A space's icon in its header. Tap to choose what the space is for and its colour.
import { useEffect, useRef, useState } from 'react'
import type { Space } from '../lib/types'
import { updateSpace } from '../lib/store'
import { KINDS, kindOf } from '../lib/kinds'
import { Glyph } from './Glyph'
import { LABEL_NAMES, lab } from './bits'
import { feel } from '../lib/feel'

export function IconPick({ sp }: { sp: Space }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const kind = kindOf(sp)
  useEffect(() => {
    if (!open) return
    const off = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    addEventListener('pointerdown', off, true); addEventListener('keydown', esc, true)
    return () => { removeEventListener('pointerdown', off, true); removeEventListener('keydown', esc, true) }
  }, [open])
  return (
    <div className="ipick" ref={ref}>
      <button className="ipick-btn" aria-label="Icon and colour" aria-expanded={open} onClick={() => { setOpen(!open); feel('tap') }}>
        <Glyph key={sp.id} kind={kind} color={lab(sp.color)} size={34} className="arrive" />
      </button>
      {open && (
        <div className="ipick-pop" role="dialog" aria-label="Icon and colour">
          <div className="ipick-kinds">
            {KINDS.map(({ k, name }) => (
              <button key={k} className={'ipick-k' + (k === kind ? ' on' : '')} aria-pressed={k === kind} title={name} aria-label={name}
                onClick={() => { updateSpace(sp.id, { kind: k }); feel('tap') }}>
                <Glyph kind={k} color={lab(sp.color)} size={30} /><span>{name}</span>
              </button>
            ))}
          </div>
          <div className="ipick-colors" role="radiogroup" aria-label="Colour">
            {LABEL_NAMES.map((n, i) => (
              <button key={n} role="radio" aria-checked={sp.color % 8 === i} aria-label={n} title={n} className={'ipick-c' + (sp.color % 8 === i ? ' on' : '')}
                style={{ background: lab(i) }} onClick={() => { updateSpace(sp.id, { color: i }); feel('tap') }} />
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
