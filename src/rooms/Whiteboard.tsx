/*
 * The room's whiteboard: an infinite canvas everyone shares live.
 * Tools sit in a floating bar at the bottom: select, hand, pen, highlighter, shapes (rectangle,
 * ellipse, arrow, line), sticky note, text, eraser. A small style row above it sets colour and
 * stroke. Anything can be moved; notes and shapes resize from their corner; Delete removes,
 * ⌘D duplicates, arrows nudge, Space pans, ⌘/Ctrl + scroll zooms. Templates open as a gallery.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import * as Y from 'yjs'
import type { RoomConn } from './conn'
import type { Me } from './me'
import { Icon, lab } from '../ui/bits'
import { uid } from '../lib/store'
import { feel } from '../lib/feel'

type Ink = { id: string; t: 'ink'; pts: number[]; c: number; z: number; w?: number; hl?: boolean }
type Note = { id: string; t: 'note'; x: number; y: number; text: string; c: number; z: number; w?: number; h?: number }
type Txt = { id: string; t: 'text'; x: number; y: number; text: string; z: number; c?: number; fs?: number }
type Shape = { id: string; t: 'shape'; s: 'rect' | 'ellipse' | 'arrow' | 'line'; x: number; y: number; w: number; h: number; c: number; z: number; sw?: number }
type Item = Ink | Note | Txt | Shape
type Tool = 'select' | 'hand' | 'pen' | 'hl' | 'rect' | 'ellipse' | 'arrow' | 'line' | 'note' | 'text' | 'erase'

const INKS = ['var(--ink)', 'var(--lake)', 'var(--clay)', 'var(--sage)', 'var(--l1)', 'var(--l6)']
const WIDTHS = [2, 3.5, 6]
const NOTES = [-1, 1, 0, 4, 5, 6] // sticky paper: canary, peach, rose, mint, sky, lilac
const noteBg = (c: number) => (c < 0 ? 'var(--sty)' : `var(--st${c % 8})`)
const NW = 176, NH = 132
const LOCAL = 'wb-local'
const SHAPES: Tool[] = ['rect', 'ellipse', 'arrow', 'line']

function smooth(p: number[]) {
  if (p.length < 4) return p.length === 2 ? `M${p[0]},${p[1]}l0.1,0` : ''
  let d = `M${p[0]},${p[1]}`
  for (let i = 2; i < p.length - 2; i += 2) {
    const mx = (p[i] + p[i + 2]) / 2, my = (p[i + 1] + p[i + 3]) / 2
    d += `Q${p[i]},${p[i + 1]} ${mx.toFixed(1)},${my.toFixed(1)}`
  }
  return d + `L${p[p.length - 2]},${p[p.length - 1]}`
}
const box = (it: Item) => {
  if (it.t === 'ink') { const xs = it.pts.filter((_, i) => i % 2 === 0), ys = it.pts.filter((_, i) => i % 2 === 1); return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) } }
  if (it.t === 'note') return { x: it.x, y: it.y, w: it.w ?? NW, h: it.h ?? NH }
  if (it.t === 'text') { const fs = it.fs ?? 18; return { x: it.x, y: it.y - 4, w: Math.max(40, it.text.length * fs * 0.56), h: fs * 1.6 } }
  return { x: Math.min(it.x, it.x + it.w), y: Math.min(it.y, it.y + it.h), w: Math.abs(it.w), h: Math.abs(it.h) }
}

// Small line icons for the tools, drawn to match the rest of the interface.
const TI: Record<Tool, ReactNode> = {
  select: <path d="M7 4.5 17.5 12l-5 1.3-2.6 4.7z" />,
  hand: <path d="M8.5 12V6.8a1.3 1.3 0 0 1 2.6 0V11m0-5.6a1.3 1.3 0 0 1 2.6 0V11m0-4.4a1.3 1.3 0 0 1 2.6 0V12m0-3a1.3 1.3 0 0 1 2.6 0v4.6a6 6 0 0 1-6 6h-.8a6 6 0 0 1-4.6-2.2L5.6 14a1.3 1.3 0 0 1 2-1.7l.9 1" />,
  pen: <><path d="M15.5 5.5 18.5 8.5 9 18l-4 1 1-4z" /><path d="M13.5 7.5l3 3" /></>,
  hl: <><path d="M14 5 19 10l-7 7H8v-4z" /><path d="M5 20h8" /></>,
  rect: <rect x="5" y="6.5" width="14" height="11" rx="2" />,
  ellipse: <ellipse cx="12" cy="12" rx="7.5" ry="5.8" />,
  arrow: <><path d="M5 19 19 5" /><path d="M11 5h8v8" /></>,
  line: <path d="M5 19 19 5" />,
  note: <><path d="M6 5h12v9l-5 5H6z" /><path d="M13 19v-5h5" /></>,
  text: <><path d="M6 6.5h12M12 6.5V18" /></>,
  erase: <><path d="m8.5 19-3.2-3.2a1.6 1.6 0 0 1 0-2.3l8-8a1.6 1.6 0 0 1 2.3 0l3.4 3.4a1.6 1.6 0 0 1 0 2.3L12 19z" /><path d="M8.5 19H19" /></>,
}
const TOOLS: [Tool, string, string][] = [['select', 'Select', 'V'], ['hand', 'Hand', 'H'], ['pen', 'Pen', 'P'], ['hl', 'Highlighter', 'M'], ['rect', 'Rectangle', 'R'], ['ellipse', 'Ellipse', 'O'], ['arrow', 'Arrow', 'A'], ['line', 'Line', 'L'], ['note', 'Sticky note', 'N'], ['text', 'Text', 'T'], ['erase', 'Eraser', 'E']]
const KEYS: Record<string, Tool> = Object.fromEntries(TOOLS.map(([t, , k]) => [k.toLowerCase(), t]))

export function Whiteboard({ conn, me, onMakeCard }: { conn: RoomConn; me: Me; onMakeCard: (text: string) => void }) {
  const map = conn.doc.getMap<Item>('wb')
  const um = useMemo(() => new Y.UndoManager(map, { trackedOrigins: new Set([LOCAL]) }), [map])
  useEffect(() => () => um.destroy(), [um])
  const [, force] = useState(0)
  useEffect(() => { const f = () => force(x => x + 1); map.observe(f); return () => map.unobserve(f) }, [map])
  const svg = useRef<SVGSVGElement>(null), wrap = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ x: 0, y: 0, k: 1 })
  const [tool, setTool] = useState<Tool>('select')
  const [color, setColor] = useState(0)
  const [width, setWidth] = useState(1)
  const [noteC, setNoteC] = useState(-1)
  const [sel, setSel] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [live, setLive] = useState<number[] | null>(null)
  const [ghost, setGhost] = useState<Shape | null>(null)
  const [space, setSpace] = useState(false)
  const [gallery, setGallery] = useState(false)
  const [clearArmed, setClearArmed] = useState(false)
  const drag = useRef<{ kind: 'pan' | 'move' | 'resize' | 'pen' | 'shape' | 'erase'; sx: number; sy: number; ox: number; oy: number; id?: string; orig?: Item } | null>(null)
  const lastCur = useRef(0)

  const set = (it: Item) => conn.doc.transact(() => map.set(it.id, it), LOCAL)
  const del = (id: string) => conn.doc.transact(() => map.delete(id), LOCAL)
  const items = [...map.values()].sort((a, b) => a.z - b.z)
  const topZ = () => (items.at(-1)?.z ?? 0) + 1
  const toBoard = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left - view.x) / view.k, y: (e.clientY - r.top - view.y) / view.k }
  }
  const center = () => { const r = svg.current!.getBoundingClientRect(); return { x: (r.width / 2 - view.x) / view.k, y: (r.height / 2 - view.y) / view.k } }
  const pick = (t: Tool) => { setTool(t); setSel(null); feel('tap'); wrap.current?.focus({ preventScroll: true }) }

  const down = (e: React.PointerEvent) => {
    if (editing) return
    e.preventDefault()
    wrap.current?.focus({ preventScroll: true })
    setGallery(false)
    const p = toBoard(e)
    const el = e.target as Element
    const target = el.closest('[data-id]')?.getAttribute('data-id') ?? null
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    if (e.button === 1 || space || tool === 'hand' || (tool === 'select' && !target && !el.closest('[data-handle]'))) {
      drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: view.x, oy: view.y }; if (tool === 'select') setSel(null); return
    }
    if (tool === 'select') {
      const h = el.closest('[data-handle]')?.getAttribute('data-handle')
      if (h) { const it = map.get(h)!; drag.current = { kind: 'resize', sx: p.x, sy: p.y, ox: 0, oy: 0, id: h, orig: it }; return }
      if (target) { const it = map.get(target)!; setSel(target); drag.current = { kind: 'move', sx: p.x, sy: p.y, ox: 0, oy: 0, id: target, orig: { ...it, z: topZ() } }; return }
    }
    if (tool === 'pen' || tool === 'hl') { drag.current = { kind: 'pen', sx: 0, sy: 0, ox: 0, oy: 0 }; setLive([Math.round(p.x), Math.round(p.y)]); return }
    if (SHAPES.includes(tool)) { drag.current = { kind: 'shape', sx: p.x, sy: p.y, ox: 0, oy: 0 }; setGhost({ id: uid(), t: 'shape', s: tool as Shape['s'], x: p.x, y: p.y, w: 0, h: 0, c: color, z: topZ(), sw: WIDTHS[width] }); return }
    if (tool === 'erase') { drag.current = { kind: 'erase', sx: 0, sy: 0, ox: 0, oy: 0 }; if (target) del(target); return }
    if (tool === 'note' || tool === 'text') {
      const id = uid()
      set(tool === 'note' ? { id, t: 'note', x: p.x - NW / 2, y: p.y - NH / 2, text: '', c: noteC, z: topZ() } : { id, t: 'text', x: p.x, y: p.y, text: '', z: topZ(), c: color })
      setSel(id); setEditing(id); setTool('select')
    }
  }
  const move = (e: React.PointerEvent) => {
    const p = toBoard(e)
    const now = performance.now()
    if (now - lastCur.current > 50) { lastCur.current = now; conn.awareness.setLocalStateField('cur', { x: Math.round(p.x), y: Math.round(p.y) }) }
    const d = drag.current
    if (!d) return
    const dx = p.x - d.sx, dy = p.y - d.sy
    if (d.kind === 'pan') setView(v => ({ ...v, x: d.ox + e.clientX - d.sx, y: d.oy + e.clientY - d.sy }))
    else if (d.kind === 'move' && d.orig) {
      const o = d.orig
      set(o.t === 'ink' ? { ...o, pts: o.pts.map((v, i) => Math.round(v + (i % 2 ? dy : dx))) } : { ...o, x: o.x + dx, y: o.y + dy })
    } else if (d.kind === 'resize' && d.orig) {
      const o = d.orig
      if (o.t === 'note') set({ ...o, w: Math.max(120, (o.w ?? NW) + dx), h: Math.max(90, (o.h ?? NH) + dy) })
      if (o.t === 'shape') set({ ...o, w: o.w + dx, h: o.h + dy })
      if (o.t === 'text') set({ ...o, fs: Math.min(64, Math.max(12, (o.fs ?? 18) + dy / 3)) })
    } else if (d.kind === 'pen') setLive(l => { if (!l) return l; const [lx, ly] = l.slice(-2); return Math.hypot(p.x - lx, p.y - ly) * view.k < 2 ? l : [...l, Math.round(p.x), Math.round(p.y)] })
    else if (d.kind === 'shape') setGhost(g => {
      if (!g) return g
      let w = dx, h = dy
      if (e.shiftKey) { if (g.s === 'rect' || g.s === 'ellipse') { const m = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * m; h = Math.sign(h || 1) * m } else if (Math.abs(w) > Math.abs(h) * 2) h = 0; else if (Math.abs(h) > Math.abs(w) * 2) w = 0 }
      return { ...g, w, h }
    })
    else if (d.kind === 'erase') { const id = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-id]')?.getAttribute('data-id'); if (id && map.has(id)) del(id) }
  }
  const up = () => {
    const d = drag.current
    drag.current = null
    if (d?.kind === 'pen' && live) { set({ id: uid(), t: 'ink', pts: live, c: color, z: topZ(), w: tool === 'hl' ? 14 : WIDTHS[width], hl: tool === 'hl' || undefined }); setLive(null) }
    if (d?.kind === 'shape' && ghost) { if (Math.abs(ghost.w) + Math.abs(ghost.h) > 6) { set(ghost); setSel(ghost.id); setTool('select') } setGhost(null) }
  }
  const zoomAt = (k: number, mx?: number, my?: number) => {
    const r = svg.current!.getBoundingClientRect()
    const cx = mx ?? r.width / 2, cy = my ?? r.height / 2
    k = Math.min(4, Math.max(0.2, k))
    setView(v => ({ k, x: cx - ((cx - v.x) / v.k) * k, y: cy - ((cy - v.y) / v.k) * k }))
  }
  const wheel = (e: React.WheelEvent) => {
    const r = svg.current!.getBoundingClientRect()
    if (e.ctrlKey || e.metaKey) zoomAt(view.k * Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top)
    else setView(v => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }))
  }
  const fit = () => {
    if (!items.length) { setView({ x: 0, y: 0, k: 1 }); return }
    const bs = items.map(box)
    const x0 = Math.min(...bs.map(b => b.x)), y0 = Math.min(...bs.map(b => b.y)), x1 = Math.max(...bs.map(b => b.x + b.w)), y1 = Math.max(...bs.map(b => b.y + b.h))
    const r = svg.current!.getBoundingClientRect()
    const k = Math.min(1.6, Math.max(0.2, Math.min((r.width - 120) / (x1 - x0 || 1), (r.height - 160) / (y1 - y0 || 1))))
    setView({ k, x: r.width / 2 - ((x0 + x1) / 2) * k, y: (r.height - 60) / 2 - ((y0 + y1) / 2) * k })
  }
  useEffect(() => {
    const el = svg.current
    if (!el) return
    const stop = (e: WheelEvent) => e.preventDefault()
    el.addEventListener('wheel', stop, { passive: false })
    return () => el.removeEventListener('wheel', stop)
  }, [])
  useEffect(() => () => conn.awareness.setLocalStateField('cur', null), [conn])

  const duplicate = () => {
    const it = sel ? map.get(sel) : undefined
    if (!it) return
    const id = uid(), z = topZ()
    const copy: Item = it.t === 'ink' ? { ...it, id, z, pts: it.pts.map(v => v + 24) } : { ...it, id, z, x: it.x + 24, y: it.y + 24 }
    set(copy); setSel(id); feel('tap')
  }
  const key = (e: React.KeyboardEvent) => {
    if (editing) return
    const mod = e.metaKey || e.ctrlKey
    if (e.key === ' ') { setSpace(true); e.preventDefault(); e.stopPropagation(); return }
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { del(sel); setSel(null); e.stopPropagation(); return }
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.stopPropagation(); e.shiftKey ? um.redo() : um.undo(); return }
    if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); e.stopPropagation(); duplicate(); return }
    if (e.key === 'Escape') { setSel(null); setGallery(false); e.stopPropagation(); return }
    if (sel && e.key.startsWith('Arrow')) {
      const it = map.get(sel); if (!it) return
      const n = e.shiftKey ? 10 : 1, ddx = e.key === 'ArrowLeft' ? -n : e.key === 'ArrowRight' ? n : 0, ddy = e.key === 'ArrowUp' ? -n : e.key === 'ArrowDown' ? n : 0
      set(it.t === 'ink' ? { ...it, pts: it.pts.map((v, i) => v + (i % 2 ? ddy : ddx)) } : { ...it, x: it.x + ddx, y: it.y + ddy })
      e.preventDefault(); e.stopPropagation(); return
    }
    if (!mod && KEYS[e.key.toLowerCase()]) { pick(KEYS[e.key.toLowerCase()]); e.stopPropagation() }
  }

  // ---- templates ----
  const template = (name: string) => {
    const c = center()
    let z = topZ()
    const add: Item[] = []
    const rect = (x: number, y: number, w: number, h: number, col = 0) => add.push({ id: uid(), t: 'shape', s: 'rect', x, y, w, h, c: col, z: z++, sw: 1.5 })
    const arrow = (x1: number, y1: number, x2: number, y2: number) => add.push({ id: uid(), t: 'shape', s: 'arrow', x: x1, y: y1, w: x2 - x1, h: y2 - y1, c: 0, z: z++, sw: 2 })
    const line = (x1: number, y1: number, x2: number, y2: number) => add.push({ id: uid(), t: 'shape', s: 'line', x: x1, y: y1, w: x2 - x1, h: y2 - y1, c: 0, z: z++, sw: 1.5 })
    const text = (x: number, y: number, t: string, fs = 18) => add.push({ id: uid(), t: 'text', x, y, text: t, z: z++, fs })
    const note = (x: number, y: number, t: string, col = -1) => add.push({ id: uid(), t: 'note', x, y, text: t, c: col, z: z++ })
    if (name === 'kanban') ['To do', 'Doing', 'Done'].forEach((t, i) => { rect(c.x - 330 + i * 230, c.y - 200, 210, 400); text(c.x - 314 + i * 230, c.y - 176, t) })
    if (name === 'swot') [['Strengths', 3], ['Weaknesses', 0], ['Opportunities', 5], ['Threats', 1]].forEach(([t], i) => { const x = c.x - 300 + (i % 2) * 304, y = c.y - 220 + Math.floor(i / 2) * 224; rect(x, y, 296, 216); text(x + 16, y + 24, t as string) })
    if (name === 'matrix') {
      arrow(c.x - 260, c.y + 200, c.x - 260, c.y - 220); arrow(c.x - 260, c.y + 200, c.x + 280, c.y + 200)
      line(c.x + 10, c.y - 200, c.x + 10, c.y + 190); line(c.x - 250, c.y - 5, c.x + 270, c.y - 5)
      text(c.x - 240, c.y - 180, 'Quick wins'); text(c.x + 30, c.y - 180, 'Big bets'); text(c.x - 240, c.y + 24, 'Fill-ins'); text(c.x + 30, c.y + 24, 'Money pits')
      text(c.x - 254, c.y - 236, 'Impact', 14); text(c.x + 240, c.y + 230, 'Effort', 14)
    }
    if (name === 'tree') { note(c.x - NW / 2, c.y - 240, 'Key question?', 5); [-1, 0, 1].forEach(i => { arrow(c.x, c.y - 104, c.x + i * 230, c.y - 30); note(c.x + i * 230 - NW / 2, c.y - 20, `Driver ${i + 2}`) }) }
    if (name === 'retro') ['Went well', 'To improve', 'Actions'].forEach((t, i) => { rect(c.x - 340 + i * 232, c.y - 210, 216, 420, [3, 0, 5][i]); text(c.x - 324 + i * 232, c.y - 186, t) })
    if (name === 'mind') { note(c.x - NW / 2, c.y - NH / 2, 'Central idea', 4); [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sy], i) => { arrow(c.x + sx * 70, c.y + sy * 50, c.x + sx * 210, c.y + sy * 150); note(c.x + sx * 290 - NW / 2, c.y + sy * 190 - NH / 2, `Branch ${i + 1}`, [-1, 1, 5, 6][i]) }) }
    conn.doc.transact(() => add.forEach(it => map.set(it.id, it)), LOCAL)
    setGallery(false); feel('success'); wrap.current?.focus({ preventScroll: true }); setTimeout(fit, 30)
  }
  const TEMPLATES: [string, string, string][] = [['kanban', 'Kanban', 'Three columns'], ['swot', 'SWOT', 'Four quadrants'], ['matrix', '2×2 matrix', 'Impact vs effort'], ['tree', 'Issue tree', 'Question to drivers'], ['retro', 'Retro', 'Went well, improve, actions'], ['mind', 'Mind map', 'An idea and branches']]

  const selItem = sel ? map.get(sel) : undefined
  const recolor = (c: number) => { if (!selItem) return; if (selItem.t === 'note') set({ ...selItem, c }); else set({ ...selItem, c } as Item) }
  const others = [...conn.awareness.getStates()].filter(([cid, s]) => cid !== conn.doc.clientID && s?.cur && s?.user) as [number, { cur: { x: number; y: number }; user: Me }][]
  const styleFor: 'ink' | 'note' | null = selItem ? (selItem.t === 'note' ? 'note' : 'ink') : tool === 'note' ? 'note' : ['pen', 'hl', ...SHAPES, 'text'].includes(tool) ? 'ink' : null
  const curColor = selItem && selItem.t !== 'note' ? (selItem.c ?? 0) : color
  const curNote = selItem?.t === 'note' ? selItem.c : noteC
  const showWidth = !selItem && ['pen', ...SHAPES].includes(tool)

  const renderShape = (s: Shape, key?: string) => {
    const stroke = INKS[s.c] ?? INKS[0], sw = s.sw ?? 2
    const common = { 'data-id': key ? s.id : undefined, fill: 'none', stroke, strokeWidth: sw, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
    const b = box(s)
    if (s.s === 'rect') return <rect key={key} {...common} x={b.x} y={b.y} width={b.w} height={b.h} rx={8} fill={s.c ? `color-mix(in oklch, ${stroke} 6%, transparent)` : 'transparent'} />
    if (s.s === 'ellipse') return <ellipse key={key} {...common} cx={b.x + b.w / 2} cy={b.y + b.h / 2} rx={b.w / 2} ry={b.h / 2} fill="transparent" />
    const x2 = s.x + s.w, y2 = s.y + s.h, a = Math.atan2(s.h, s.w), L = 10 + sw * 2
    return (
      <g key={key} data-id={key ? s.id : undefined}>
        <path d={`M${s.x},${s.y}L${x2},${y2}`} stroke="transparent" strokeWidth={14} />
        <path {...common} data-id={undefined} d={`M${s.x},${s.y}L${x2},${y2}` + (s.s === 'arrow' ? `M${x2 - L * Math.cos(a - 0.45)},${y2 - L * Math.sin(a - 0.45)}L${x2},${y2}L${x2 - L * Math.cos(a + 0.45)},${y2 - L * Math.sin(a + 0.45)}` : '')} />
      </g>
    )
  }

  return (
    <div ref={wrap} className={'wb' + (space ? ' panning' : '')} tabIndex={0} onKeyDown={key} onKeyUp={e => { if (e.key === ' ') setSpace(false) }} aria-label="Whiteboard">
      <svg ref={svg} className={'wb-c tool-' + (space ? 'hand' : tool)} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onWheel={wheel}
        onPointerLeave={() => conn.awareness.setLocalStateField('cur', null)}>
        <defs><pattern id="wbdots" width={24 * view.k} height={24 * view.k} patternUnits="userSpaceOnUse" x={view.x} y={view.y}><circle cx={1} cy={1} r={.9} fill="var(--line)" /></pattern></defs>
        <rect width="100%" height="100%" fill="url(#wbdots)" />
        <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
          {items.map(it => it.t === 'ink'
            ? <path key={it.id} data-id={it.id} d={smooth(it.pts)} fill="none" stroke={INKS[it.c] ?? INKS[0]} strokeOpacity={it.hl ? 0.3 : 1} strokeWidth={it.w ?? 3} strokeLinecap="round" strokeLinejoin="round" />
            : it.t === 'shape' ? renderShape(it, it.id)
            : it.t === 'note'
              ? <foreignObject key={it.id} data-id={it.id} x={it.x} y={it.y} width={it.w ?? NW} height={it.h ?? NH} onDoubleClick={() => { setSel(it.id); setEditing(it.id) }}>
                  <div className="wb-note" style={{ '--sticky': noteBg(it.c) } as CSSProperties}>
                    {editing === it.id
                      ? <textarea autoFocus defaultValue={it.text} aria-label="Note text" onBlur={e => { const v = e.target.value; if (!v.trim()) del(it.id); else set({ ...it, text: v }); setEditing(null) }} onKeyDown={e => { if (e.key === 'Escape') (e.target as HTMLTextAreaElement).blur() }} />
                      : <p>{it.text}</p>}
                  </div>
                </foreignObject>
              : <foreignObject key={it.id} data-id={it.id} x={it.x} y={it.y - 4} width={Math.max(260, box(it).w + 40)} height={(it.fs ?? 18) * 1.9} onDoubleClick={() => { setSel(it.id); setEditing(it.id) }}>
                  {editing === it.id
                    ? <input className="wb-text" style={{ fontSize: it.fs ?? 18, color: INKS[it.c ?? 0] }} autoFocus defaultValue={it.text} aria-label="Text" onBlur={e => { const v = e.target.value; if (!v.trim()) del(it.id); else set({ ...it, text: v }); setEditing(null) }} onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur() }} />
                    : <div className="wb-text" style={{ fontSize: it.fs ?? 18, color: INKS[it.c ?? 0] }}>{it.text}</div>}
                </foreignObject>)}
          {live && <path d={smooth(live)} fill="none" stroke={INKS[color]} strokeOpacity={tool === 'hl' ? 0.3 : 1} strokeWidth={tool === 'hl' ? 14 : WIDTHS[width]} strokeLinecap="round" strokeLinejoin="round" />}
          {ghost && renderShape(ghost)}
          {selItem && !editing && (() => {
            const b = box(selItem), pad = 6 / view.k
            return <g className="wb-sel">
              <rect x={b.x - pad} y={b.y - pad} width={b.w + pad * 2} height={b.h + pad * 2} rx={6 / view.k} fill="none" strokeWidth={1 / view.k} />
              {selItem.t !== 'ink' && <circle data-handle={selItem.id} cx={b.x + b.w + pad} cy={b.y + b.h + pad} r={5 / view.k} strokeWidth={1 / view.k} />}
            </g>
          })()}
          {others.map(([cid, s]) => (
            <g key={cid} transform={`translate(${s.cur.x},${s.cur.y}) scale(${1 / view.k})`} className="wb-cur">
              <path d="M0,0 L0,16 L4.5,12 L8,19 L10.5,18 L7,11 L13,11 Z" fill={lab(s.user.color)} stroke="var(--surface)" strokeWidth={1.5} />
              <text x={14} y={24} fill={lab(s.user.color)}>{s.user.name}</text>
            </g>
          ))}
        </g>
      </svg>

      {/* top right: templates, history, zoom */}
      <div className="wb-top">
        <span className="wb-tpl">
          <button className="wb-chip" aria-expanded={gallery} onClick={() => setGallery(!gallery)}>Templates</button>
          {gallery && (
            <div className="wb-gallery" role="dialog" aria-label="Templates">
              {TEMPLATES.map(([k, n, d]) => <button key={k} className="wb-tcard" onClick={() => template(k)}><i className={'tp tp-' + k} aria-hidden="true" /><b>{n}</b><small>{d}</small></button>)}
            </div>
          )}
        </span>
        <span className="wb-group">
          <button className="wb-ib" aria-label="Undo" title="Undo" onClick={() => um.undo()}><Icon n="undo" s={15} /></button>
          <button className="wb-ib flip" aria-label="Redo" title="Redo" onClick={() => um.redo()}><Icon n="undo" s={15} /></button>
        </span>
        <span className="wb-group">
          <button className="wb-ib" aria-label="Zoom out" onClick={() => zoomAt(view.k / 1.2)}>−</button>
          <button className="wb-ib num wide" aria-label="Fit to content" title="Fit to content" onClick={fit}>{Math.round(view.k * 100)}%</button>
          <button className="wb-ib" aria-label="Zoom in" onClick={() => zoomAt(view.k * 1.2)}>+</button>
        </span>
        {items.length > 0 && <button className={'wb-chip' + (clearArmed ? ' armed' : '')} onClick={() => { if (!clearArmed) { setClearArmed(true); setTimeout(() => setClearArmed(false), 2500); return } conn.doc.transact(() => [...map.keys()].forEach(k => map.delete(k)), LOCAL); setClearArmed(false); setSel(null) }}>{clearArmed ? 'Clear all?' : 'Clear'}</button>}
      </div>

      {/* style row: colour, stroke, and actions for what's selected */}
      {(styleFor || selItem) && (
        <div className="wb-style">
          {styleFor === 'note'
            ? NOTES.map(c => <button key={c} className={'wb-dot' + (curNote === c ? ' on' : '')} style={{ background: noteBg(c) }} aria-label="Note colour" aria-pressed={curNote === c} onClick={() => selItem ? recolor(c) : setNoteC(c)} />)
            : styleFor === 'ink' && INKS.map((c, i) => <button key={c} className={'wb-dot' + (curColor === i ? ' on' : '')} style={{ background: c }} aria-label={`Colour ${i + 1}`} aria-pressed={curColor === i} onClick={() => selItem ? recolor(i) : setColor(i)} />)}
          {showWidth && <><i className="wb-sep" />{WIDTHS.map((w, i) => <button key={w} className={'wb-w' + (width === i ? ' on' : '')} aria-label={`Stroke ${i + 1}`} aria-pressed={width === i} onClick={() => setWidth(i)}><i style={{ height: w }} /></button>)}</>}
          {selItem && <>
            <i className="wb-sep" />
            {selItem.t === 'note' && selItem.text.trim() && <button className="wb-act" onClick={() => onMakeCard(selItem.text.trim())}>Make card</button>}
            <button className="wb-act" onClick={duplicate}>Duplicate</button>
            <button className="wb-act" onClick={() => { del(selItem.id); setSel(null) }}>Delete</button>
          </>}
        </div>
      )}

      {/* the tool bar */}
      <div className="wb-bar" role="toolbar" aria-label="Whiteboard tools">
        {TOOLS.map(([t, label, k], i) => (
          <span key={t} style={{ display: 'contents' }}>
            {(i === 2 || i === 4 || i === 8 || i === 10) && <i className="wb-sep" />}
            <button className={'wb-tool' + (tool === t ? ' on' : '')} aria-pressed={tool === t} aria-label={`${label} (${k})`} title={`${label}  ${k}`} onClick={() => pick(t)}>
              <svg viewBox="0 0 24 24" aria-hidden="true">{TI[t]}</svg>
            </button>
          </span>
        ))}
      </div>
      {!items.length && !live && !ghost && <p className="wb-empty">Draw, add a note, or start from a template</p>}
      <span className="sr" aria-live="polite">{me.name}</span>
    </div>
  )
}
