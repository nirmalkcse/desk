/*
 * Framing your photo before it's sent: the photo under a round window. Drag to move it; pinch, scroll or slide to
 * zoom. It always covers the window, so there's never an empty edge. Only the framed square leaves the device.
 */
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { cropPhoto } from '../lib/photos'
import { feel } from '../lib/feel'
import { Icon } from './bits'

const V = 288, ZMAX = 4
type Frame = { z: number; x: number; y: number }

export function PhotoCrop({ file, done, cancel }: { file: File; done: (b: Blob) => void; cancel: () => void }) {
  const [img, setImg] = useState<ImageBitmap | null>(null), [url, setUrl] = useState(''), [bad, setBad] = useState(false), [busy, setBusy] = useState(false)
  const [f, setF] = useState<Frame>({ z: 1, x: 0, y: 0 }), stage = useRef<HTMLDivElement>(null), pts = useRef(new Map<number, { x: number; y: number }>())
  useEffect(() => {
    const u = URL.createObjectURL(file); setUrl(u)
    void createImageBitmap(file).then(b => { setImg(b); const s = V / Math.min(b.width, b.height); setF({ z: 1, x: (V - b.width * s) / 2, y: (V - b.height * s) / 2 }) }, () => setBad(true))
    return () => URL.revokeObjectURL(u)
  }, [file])
  const base = img ? V / Math.min(img.width, img.height) : 1
  /** Keeps the photo covering the window. */
  const fit = (n: Frame): Frame => { if (!img) return n; const z = Math.min(ZMAX, Math.max(1, n.z)), s = base * z; return { z, x: Math.min(0, Math.max(V - img.width * s, n.x)), y: Math.min(0, Math.max(V - img.height * s, n.y)) } }
  /** Zoom keeping the point (px, py) of the window still: the centre unless you zoom where you point. */
  const zoomTo = (z: number, px = V / 2, py = V / 2) => setF(o => { const k = Math.min(ZMAX, Math.max(1, z)) / o.z; return fit({ z: o.z * k, x: px - (px - o.x) * k, y: py - (py - o.y) * k }) })
  const local = (e: { clientX: number; clientY: number }) => { const r = stage.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
  const down = (e: React.PointerEvent) => { e.currentTarget.setPointerCapture(e.pointerId); pts.current.set(e.pointerId, local(e)) }
  const move = (e: React.PointerEvent) => {
    const m = pts.current, was = m.get(e.pointerId); if (!was) return
    const now = local(e)
    if (m.size === 1) setF(o => fit({ ...o, x: o.x + now.x - was.x, y: o.y + now.y - was.y }))
    else if (m.size === 2) {
      const [a, b] = [...m.entries()].map(([id, p]) => id === e.pointerId ? now : p), [a0, b0] = [...m.values()]
      const d = Math.hypot(a.x - b.x, a.y - b.y), d0 = Math.hypot(a0.x - b0.x, a0.y - b0.y)
      if (d0 > 0) setF(o => { const k = Math.min(ZMAX, Math.max(1, o.z * d / d0)) / o.z, cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2; return fit({ z: o.z * k, x: cx - (cx - o.x) * k, y: cy - (cy - o.y) * k }) })
    }
    m.set(e.pointerId, now)
  }
  const up = (e: React.PointerEvent) => { pts.current.delete(e.pointerId) }
  useEffect(() => {
    const el = stage.current; if (!el) return
    const wheel = (e: WheelEvent) => { e.preventDefault(); const p = local(e); setF(o => { const z = Math.min(ZMAX, Math.max(1, o.z * Math.exp(-e.deltaY / 400))), k = z / o.z; return fit({ z, x: p.x - (p.x - o.x) * k, y: p.y - (p.y - o.y) * k }) }) }
    el.addEventListener('wheel', wheel, { passive: false }); return () => el.removeEventListener('wheel', wheel)
  })
  const use = async () => {
    if (!img || busy) return
    setBusy(true); const s = base * f.z
    try { done(await cropPhoto(img, { x: -f.x / s, y: -f.y / s, side: V / s })); feel('success') } catch { setBusy(false) }
  }
  const key = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 24 : 8, k = e.key
    if (k === 'Escape') { e.preventDefault(); cancel() }
    else if (k === 'Enter') { e.preventDefault(); void use() }
    else if (k === '+' || k === '=') zoomTo(f.z * 1.1)
    else if (k === '-') zoomTo(f.z / 1.1)
    else if (k.startsWith('Arrow')) { e.preventDefault(); setF(o => fit({ ...o, x: o.x + (k === 'ArrowLeft' ? step : k === 'ArrowRight' ? -step : 0), y: o.y + (k === 'ArrowUp' ? step : k === 'ArrowDown' ? -step : 0) })) }
  }
  return createPortal(
    <div className="overlay pc-overlay" onPointerDown={e => { if (e.target === e.currentTarget) cancel() }}>
      <div className="dialog pc" role="dialog" aria-modal="true" aria-label="Frame your photo" onKeyDown={key}>
        <header className="pc-head"><b>Frame your photo</b><small>Drag to move it. Pinch, scroll or slide to zoom.</small></header>
        <div ref={stage} className={'pc-stage' + (img ? ' ready' : '')} tabIndex={0} aria-label="Photo. Arrow keys move it, plus and minus zoom" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          {img && <img src={url} alt="" draggable={false} style={{ width: img.width * base * f.z, height: img.height * base * f.z, transform: `translate(${f.x}px, ${f.y}px)` }} />}
          {bad && <p className="pc-bad">This browser can’t open that photo. Try a JPEG or PNG.</p>}
          <i className="pc-window" aria-hidden="true" />
        </div>
        <label className="pc-zoom"><Icon n="person" s={13} /><input type="range" min={1} max={ZMAX} step={0.01} value={f.z} aria-label="Zoom" disabled={!img} onChange={e => zoomTo(Number(e.target.value))} /><Icon n="person" s={20} /></label>
        <footer className="pc-foot"><button type="button" className="ns-cancel" onClick={cancel}>Cancel</button><button type="button" className="btn primary" disabled={!img || busy} onClick={() => void use()} autoFocus>{busy ? 'Saving…' : 'Use photo'}</button></footer>
      </div>
    </div>, document.body)
}
