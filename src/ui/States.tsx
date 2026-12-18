/*
 * The states between the ones you came for (docs/design-plan.md, "The states pass"):
 *  - Wait: nothing for the first 300 ms (most loads are done by then), then a skeleton in the shape of what's
 *    coming, never a spinner where the shape is known.
 *  - Empty: one quiet drawing from Desk's world, one true sentence about this place, at most one thing to do.
 *  - Problem: what happened and what to do, in plain words, with a way back.
 */
import { useEffect, useState, type ReactNode } from 'react'
import { Glyph, PAGE_COLOR, type PageKind } from './Glyph'
import { Icon } from './bits'

export function Wait({ shape = 'line', label }: { shape?: 'doc' | 'room' | 'page' | 'line'; label: string }) {
  const [show, setShow] = useState(false)
  useEffect(() => { const t = setTimeout(() => setShow(true), 300); return () => clearTimeout(t) }, [])
  return (
    <div className={'wait wait-' + shape + (show ? ' on' : '')} role="status" aria-label={label}>
      {show && (shape === 'line' ? <p>{label}…</p>
        : shape === 'room' ? <><i className="sk sk-stage" /><div className="sk-side"><i className="sk sk-h" /><i className="sk" /><i className="sk" /><i className="sk short" /></div></>
        : <><i className="sk sk-title" />{Array.from({ length: shape === 'doc' ? 7 : 5 }, (_, i) => <i key={i} className={'sk' + (i % 3 === 2 ? ' short' : '')} />)}</>)}
    </div>
  )
}

type Draw = { page: PageKind } | { icon: string }
export function Empty({ draw, says, action, children }: { draw?: Draw; says: ReactNode; action?: { label: string; run: () => void }; children?: ReactNode }) {
  return (
    <div className="empty-state">
      {draw && ('page' in draw ? <Glyph kind={draw.page} color={PAGE_COLOR[draw.page]} size={48} /> : <span className="es-icon"><Icon n={draw.icon} s={26} /></span>)}
      <p>{says}</p>
      {children}
      {action && <button className="btn" onClick={action.run}>{action.label}</button>}
    </div>
  )
}

export function Problem({ says, fix, action }: { says: ReactNode; fix?: ReactNode; action?: { label: string; run: () => void } }) {
  return (
    <div className="empty-state problem" role="alert">
      <span className="es-icon"><Icon n="x" s={22} /></span>
      <p><b>{says}</b>{fix && <span> {fix}</span>}</p>
      {action && <button className="btn" onClick={action.run}>{action.label}</button>}
    </div>
  )
}
