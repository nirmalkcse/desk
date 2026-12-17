/*
 * Icons are real 3D renders: each object is modelled in three.js with physically based materials
 * (clear-coated glaze, leather, brushed aluminium, chrome, gold, frosted glass), lit in a studio
 * environment and rendered offline to sprite sheets (tools/icons). Space types come in every
 * palette colour; each has a second, hover pose with one real gesture (a drawer slides out, a bulb
 * lights, a block turns), which the icon crossfades to.
 */
import type { CSSProperties } from 'react'
import type { SpaceKind } from '../lib/kinds'

export type PageKind = 'desk' | 'logbook' | 'inbox' | 'drawer' | 'rooms'
export type GlyphKind = SpaceKind | PageKind | 'lampon' | 'lampoff'

export const PAGE_COLOR: Record<PageKind, string> = {
  desk: 'var(--l5)', logbook: 'var(--l1)', inbox: 'var(--l0)', drawer: 'var(--walnut)', rooms: 'var(--l6)',
}
const PAGES = new Set<GlyphKind>(['desk', 'logbook', 'inbox', 'drawer', 'rooms', 'lampon', 'lampoff'])
const V = 4 // bump when the renders change

export function Glyph({ kind, color, size = 32, className = '', title }: { kind: GlyphKind; color: string; size?: number; className?: string; title?: string }) {
  const page = PAGES.has(kind), n = page ? 2 : 16
  const i = page ? 0 : Number(/--l(\d)/.exec(color)?.[1] ?? 1) % 8
  const url = `${import.meta.env.BASE_URL}icons/${kind}.webp?v=${V}`
  const frame = (f: number): CSSProperties => ({ backgroundImage: `url(${url})`, backgroundSize: `${n * 100}% 100%`, backgroundPosition: `${(f / (n - 1)) * 100}% 0` })
  return (
    <span className={'g3d ' + className} data-k={kind} style={{ width: size, height: size }} role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <i style={frame(i * 2)} /><i className="g-hover" style={frame(i * 2 + 1)} />
    </span>
  )
}
