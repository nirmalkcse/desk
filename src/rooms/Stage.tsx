/*
 * Where shared screens and cameras show. One thing is big, the rest wait in a strip.
 * On a shared screen there are no drawing tools to find: move over it and everyone sees
 * where you point; press and drag to draw a line that fades by itself.
 */
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { call, useCall, type Person } from './call'
import type { Point } from './session'
import { Icon, lab } from '../ui/bits'
import { toast } from '../ui/ui'

export interface Tile { key: string; kind: 'screen' | 'cam'; p: Person; track: MediaStreamTrack }

export function tilesOf(people: Person[]): Tile[] {
  const out: Tile[] = []
  for (const k of ['screen', 'cam'] as const) for (const p of people) {
    const t = p.tracks[k]
    if (p.call?.[k] && t) out.push({ key: `${p.cid}:${k}`, kind: k, p, track: t })
  }
  return out
}
/** What to show big: other people's screens first, then your own. Cameras alone share the space equally. */
export const lead = (tiles: Tile[], pinned: string | null) =>
  tiles.find(t => t.key === pinned) ?? tiles.find(t => t.kind === 'screen' && !t.p.isMe) ?? tiles.find(t => t.kind === 'screen')

export function Video({ track, mirror, onRatio, vref }: { track: MediaStreamTrack; mirror?: boolean; onRatio?: (r: number) => void; vref?: React.RefObject<HTMLVideoElement | null> }) {
  const own = useRef<HTMLVideoElement>(null), ref = vref ?? own
  useEffect(() => {
    const el = ref.current!
    el.srcObject = new MediaStream([track])
    el.play().catch(() => {})
    return () => { el.srcObject = null }
  }, [track, ref])
  const size = () => { const el = ref.current; if (el?.videoWidth) onRatio?.(el.videoWidth / el.videoHeight) }
  return <video ref={ref} className={mirror ? 'mirror' : ''} autoPlay playsInline muted onLoadedMetadata={size} onResize={size} />
}

/** Open the share box on the call bar, from anywhere. */
export const askShare = () => { dispatchEvent(new Event('desk:share')) }

/** Your own whole screen: if Desk is on it, the preview would repeat forever, so it waits to be asked for. */
const full = (t: Tile) => t.kind === 'screen' && t.p.isMe && call.surface === 'monitor'

function Name({ t }: { t: Tile }) {
  return <span className="st-name">{t.kind === 'screen' ? <Icon n="screen" s={13} /> : !t.p.call?.mic && <Icon n="micoff" s={13} />}{t.p.isMe ? 'You' : t.p.user.name}</span>
}

export function Stage() {
  const c = useCall()
  const [pinned, setPinned] = useState<string | null>(null)
  const tiles = tilesOf(c.people())
  if (!tiles.length) return null
  const main = lead(tiles, pinned)
  const rest = tiles.filter(t => t !== main)
  return (
    <section className={'stage' + (main ? '' : ' even')} aria-label="Screens and cameras">
      {main && <Big key={main.key} t={main} />}
      {rest.length > 0 && (
        <div className={main ? 'st-strip' : 'st-grid'} style={{ '--n': Math.ceil(Math.sqrt(rest.length)) } as CSSProperties}>
          {rest.map(t => (
            <button key={t.key} className={'st-tile' + (t.p.talking && t.kind === 'cam' ? ' talking' : '')} onClick={() => setPinned(t.key)} aria-label={`Show ${t.p.isMe ? 'your' : `${t.p.user.name}’s`} ${t.kind === 'cam' ? 'camera' : 'screen'} large`}>
              {full(t) ? <span className="st-hidden"><Icon n="screen" s={20} /></span> : <Video track={t.track} mirror={t.p.isMe && t.kind === 'cam'} />}
              <Name t={t} />
            </button>
          ))}
        </div>
      )}
      {pinned && main?.key === pinned && main.kind === 'cam' && rest.length > 0 && <button className="st-even" onClick={() => setPinned(null)}>Show everyone</button>}
    </section>
  )
}

function Big({ t }: { t: Tile }) {
  const box = useRef<HTMLDivElement>(null), vid = useRef<HTMLVideoElement>(null)
  const [ratio, setRatio] = useState(16 / 9)
  const [peek, setPeek] = useState(false)
  const mine = t.kind === 'screen' && t.p.isMe, blank = full(t) && !peek
  const name = t.p.isMe ? 'You' : t.p.user.name
  const pip = async () => { try { if (document.pictureInPictureElement) await document.exitPictureInPicture(); else await vid.current?.requestPictureInPicture() } catch { toast('This browser can’t pop the video out') } }
  return (
    <div className={'st-big' + (t.kind === 'cam' && t.p.talking ? ' talking' : '')} ref={box} style={{ '--ratio': ratio } as CSSProperties}>
      <div className="st-frame">
        {blank
          ? <div className="st-hidden"><Icon n="screen" s={28} /><b>Everyone can see your whole screen</b><button className="st-btn" onClick={() => setPeek(true)}>Show preview</button></div>
          : <><Video track={t.track} vref={vid} mirror={t.p.isMe && t.kind === 'cam'} onRatio={setRatio} />{t.kind === 'screen' && <Pointers on={t.p.cid} />}</>}
      </div>
      <Name t={t} />
      <div className="st-acts">
        {mine && <button className="st-btn" onClick={askShare}>Change</button>}
        {mine && <button className="st-btn stop" onClick={() => call.unshare()}>Stop sharing</button>}
        {!blank && document.pictureInPictureEnabled && <button className="st-btn" aria-label="Pop out" title="Pop out, stays on top of other apps" onClick={pip}><Icon n="pip" s={16} /></button>}
        {!blank && document.fullscreenEnabled && <button className="st-btn" aria-label={`Full screen: ${name}`} title="Full screen" onClick={() => { if (document.fullscreenElement) void document.exitFullscreen(); else box.current?.requestFullscreen?.().catch(() => {}) }}><Icon n="expand" s={16} /></button>}
      </div>
    </div>
  )
}

// ---------- pointing and drawing ----------

interface Line { key: string; color: number; p: number[]; done: number }
const FADE = 2400

function Pointers({ on }: { on: number }) {
  const c = useCall()
  const el = useRef<HTMLDivElement>(null)
  const lines = useRef(new Map<string, Line>())
  const me = useRef<{ ink: { id: number; p: number[] } | null; sent: number; t?: ReturnType<typeof setTimeout>; last: Point | null }>({ ink: null, sent: 0, last: null })
  const [, tick] = useState(0)
  const people = (c.session?.everyone() ?? []).filter(p => p.call && p.point?.on === on)

  // Keep each line after its author lets go, then let it fade.
  const now = Date.now(), drawing = new Set<string>()
  for (const p of people) if (p.point?.ink) { const key = `${p.cid}:${p.point.ink.id}`; drawing.add(key); lines.current.set(key, { key, color: p.user.color, p: p.point.ink.p, done: 0 }) }
  for (const [k, l] of lines.current) { if (!drawing.has(k) && !l.done) l.done = now; if (l.done && now - l.done > FADE) lines.current.delete(k) }
  const fading = [...lines.current.values()].some(l => l.done)
  useEffect(() => { if (!fading) return; const t = setTimeout(() => tick(x => x + 1), FADE + 60); return () => clearTimeout(t) })

  // At most 20 updates a second; the last one always goes out.
  const send = (p: Point | null, now = false) => {
    const m = me.current
    m.last = p
    clearTimeout(m.t)
    const go = () => { m.sent = Date.now(); call.session?.conn.awareness.setLocalStateField('point', m.last) }
    const wait = 50 - (Date.now() - m.sent)
    if (now || wait <= 0) go(); else m.t = setTimeout(go, wait)
  }
  useEffect(() => { const m = me.current; return () => { clearTimeout(m.t); call.session?.field('point', null) } }, [])
  const at = (e: PointerEvent) => { const r = el.current!.getBoundingClientRect(); const f = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 1000); return [f((e.clientX - r.left) / r.width), f((e.clientY - r.top) / r.height)] as const }
  const move = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return
    const [x, y] = at(e), ink = me.current.ink
    if (ink) {
      const n = ink.p.length
      if (Math.hypot(x - ink.p[n - 2], y - ink.p[n - 1]) > 3) me.current.ink = { id: ink.id, p: [...ink.p, x, y].slice(-400) }
    }
    send({ on, x, y, ink: me.current.ink })
  }
  const up = (e: PointerEvent) => { if (!me.current.ink) return; const [x, y] = at(e); send({ on, x, y, ink: me.current.ink }, true); me.current.ink = null; setTimeout(() => send({ on, x, y, ink: null }), 60) }
  return (
    <div className="st-point" ref={el} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      onPointerDown={e => { if (e.pointerType === 'touch' || e.button) return; e.currentTarget.setPointerCapture(e.pointerId); const [x, y] = at(e); me.current.ink = { id: Date.now() % 1e9, p: [x, y] } }}
      onPointerLeave={() => { if (!me.current.ink) send(null, true) }}>
      <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
        {[...lines.current.values()].filter(l => l.p.length > 2).map(l => <polyline key={l.key} className={l.done ? 'bye' : ''} points={l.p.join(' ')} style={{ stroke: lab(l.color) }} />)}
      </svg>
      {people.filter(p => p.cid !== c.cid).map(p => (
        <span key={p.cid} className="st-cur" style={{ left: `${p.point!.x / 10}%`, top: `${p.point!.y / 10}%`, '--c': lab(p.user.color) } as CSSProperties}>
          <svg width="16" height="18" viewBox="0 0 16 18" aria-hidden="true"><path d="M1 1l13.5 7.2-6 1.6L5.4 16z" /></svg><b>{p.user.name.split(' ')[0]}</b>
        </span>
      ))}
    </div>
  )
}

/** Outside the room: what's being shown, small, in the corner. Click to go to it. */
export function Mini({ onOpen }: { onOpen: () => void }): ReactNode {
  const c = useCall()
  const others = tilesOf(c.people()).filter(t => !t.p.isMe)
  const t = lead(others, null) ?? others.find(x => x.p.talking) ?? others[0]
  if (!t) return null
  return (
    <button className={'callmini' + (t.kind === 'screen' ? ' wide' : '')} onClick={onOpen} aria-label={`${t.p.user.name}’s ${t.kind === 'screen' ? 'screen' : 'camera'}. Open the room`}>
      <Video track={t.track} /><Name t={t} />
    </button>
  )
}
