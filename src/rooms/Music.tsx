/*
 * Music for the room, and a place to hear. Links go into a queue everyone shares; each person
 * listens in their own time. The player underneath is the service's, the controls are ours.
 * Ambience is yours alone.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import type * as Y from 'yjs'
import * as amb from './ambience'
import { readLink, type Service } from './links'
import { canNext, dock, getPlayer, mute, next, play, position, prev, seek, setCorner, setQueue, setVolume, stop, toggle, undock, usePlayer, type Entry, type Player } from './player'
import { Icon, shake } from '../ui/bits'
import { toast } from '../ui/ui'
import { go } from '../ui/route'
import { feel } from '../lib/feel'
import { uid } from '../lib/store'

const Mark = ({ s }: { s: Service }) => (
  <i className={'mu-mark ' + (s === 'Spotify' ? 'sp' : 'yt')} aria-hidden="true">
    {s === 'Spotify' ? <svg viewBox="0 0 20 20"><path d="M5 8c3.6-1 7.2-.6 10 1M5.6 11c2.9-.8 5.7-.4 8 .9M6.2 13.8c2.2-.6 4.3-.3 6 .7" /></svg> : <svg viewBox="0 0 20 20"><path d="M8 6.5v7l5.5-3.5z" /></svg>}
  </i>
)
const clock = (s: number) => { const t = Math.max(0, Math.floor(s)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60); return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(t % 60).padStart(2, '0')}` }

// ---------- controls ----------

/** The line of the song. It moves every frame without React; drag it, or use the arrow keys. */
function Scrub({ p }: { p: Player }) {
  const el = useRef<HTMLDivElement>(null), left = useRef<HTMLSpanElement>(null), held = useRef<number | null>(null)
  const [grab, setGrab] = useState(false)
  const live = !p.length && p.status === 'playing' && p.at > 1, off = !p.length
  useEffect(() => {
    let raf = 0
    const draw = () => {
      const q = getPlayer(), t = held.current ?? position(q), f = q.length ? t / q.length : 0
      el.current?.style.setProperty('--f', f.toFixed(5))
      if (left.current) { const s = q.length ? clock(t) : '0:00'; if (left.current.textContent !== s) left.current.textContent = s }
      if (q.status === 'playing' || held.current !== null) raf = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(raf)
  }, [p, grab])
  const part = (e: PointerEvent) => { const r = el.current!.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) }
  const hint = (e: PointerEvent) => { const f = part(e); el.current!.style.setProperty('--h', f.toFixed(4)); el.current!.dataset.t = clock(f * p.length) }
  return (
    <div className="mu-line">
      <span className="num" ref={left} />
      <div ref={el} className={'mu-scrub' + (grab ? ' grab' : '') + (off ? ' off' : '')} role="slider" tabIndex={off ? -1 : 0} aria-label="Position in the song"
        aria-valuemin={0} aria-valuemax={Math.round(p.length)} aria-valuenow={Math.round(p.at)} aria-valuetext={`${clock(p.at)} of ${clock(p.length)}`} aria-disabled={off} style={{ '--b': p.loaded } as CSSProperties}
        onPointerDown={e => { if (off || e.button) return; e.currentTarget.setPointerCapture(e.pointerId); held.current = part(e) * p.length; setGrab(true); hint(e) }}
        onPointerMove={e => { if (off) return; hint(e); if (held.current !== null) held.current = part(e) * p.length }}
        onPointerUp={() => { if (held.current === null) return; seek(held.current); held.current = null; setGrab(false) }}
        onPointerCancel={() => { held.current = null; setGrab(false) }}
        onKeyDown={e => { const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 5 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -5 : 0; if (d) { e.preventDefault(); seek(position() + d) } else if (e.key === 'Home') seek(0) }}>
        <i className="b" /><i className="f" /><i className="k" />
      </div>
      <span className="num">{live ? 'Live' : p.length ? clock(p.length) : '–:––'}</span>
    </div>
  )
}

function Controls({ p }: { p: Player }) {
  const yt = p.track?.service !== 'Spotify', on = p.status === 'playing' || p.status === 'loading', level = p.muted ? 0 : p.volume
  const press = (f: () => void) => () => { feel('tap'); f() }
  const back = <button className="mu-b prev" aria-label="Previous" title="Previous" onClick={press(prev)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6.5v11L9.5 12zM6.5 6.5v11" /></svg></button>
  const fwd = <button className="mu-b next" aria-label="Next" title="Next" disabled={!canNext(p)} onClick={press(() => next())}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6.5v11l8.5-5.5zM17.5 6.5v11" /></svg></button>
  if (!yt) return canNext(p) ? <div className="mu-ctl few">{back}{fwd}</div> : null // Spotify's player brings its own play button and line
  return (
    <div className="mu-ctl">
      <Scrub p={p} />
      <div className="mu-vol2">
        <button className="mu-b" aria-label={level ? 'Mute the music' : 'Turn the music’s sound on'} title={level ? 'Mute' : 'Unmute'} onClick={press(mute)}><Icon n={level ? 'sound' : 'mute'} s={17} /></button>
        <input type="range" min="0" max="100" value={level} aria-label="Music volume" style={{ '--v': level / 100 } as CSSProperties} onChange={e => setVolume(Number(e.target.value))} />
      </div>
      {back}
      <button className={'mu-go' + (on ? ' on' : '') + (p.status === 'loading' ? ' wait' : '')} aria-label={on ? 'Pause' : 'Play'} onClick={press(toggle)}><i /><i /></button>
      {fwd}
      <a className="mu-b" href={p.track?.url} target="_blank" rel="noopener noreferrer" aria-label={`Open in ${p.track?.service}`} title={`Open in ${p.track?.service}`}><Icon n="out" s={16} /></a>
    </div>
  )
}

/** The picture of what's playing, blurred into light behind the controls. */
const Glow = ({ p }: { p: Player }) => <span className={'mu-glow' + (p.video && p.status === 'playing' ? ' on' : '')} aria-hidden="true" style={p.video ? { backgroundImage: `url(https://i.ytimg.com/vi/${encodeURIComponent(p.video)}/mqdefault.jpg)` } : undefined} />

// ---------- in the room ----------

export function Music({ doc, room, roomName, me }: { doc: Y.Doc; room: string; roomName: string; me: string }) {
  const meta = doc.getMap<unknown>('meta'), list = doc.getArray<Entry>('music'), titles = doc.getMap<string>('musicTitles')
  // Rooms from before there was a queue have one link, kept elsewhere.
  const old = meta.get('jam') as string | undefined, queue: Entry[] = [...(old ? [{ id: 'jam', url: old }] : []), ...list.toArray()]
  const p = usePlayer(), spot = useRef<HTMLDivElement>(null), field = useRef<HTMLInputElement>(null)
  const [sound, setSound] = useState<amb.Sound>('off'), [pick, setPick] = useState<string | null>(null), [start, setStart] = useState<string | null>(null)
  const mine = p.room === room ? p.entry : null, shown = queue.find(e => e.id === (pick ?? mine?.id)) ?? queue[0], track = shown ? readLink(shown.url) : null
  const here = !!mine && mine.id === shown?.id, ids = queue.map(e => e.id).join()
  const nameOf = (e: Entry) => { const t = readLink(e.url); return titles.get(e.id) ?? (t ? `${t.service} ${t.what}` : 'Link') }

  useEffect(() => { setQueue(room, queue) }, [room, ids]) // eslint-disable-line
  // Already playing (it followed you, and now you're back): bring it home. Leaving: it follows you.
  useLayoutEffect(() => { if (mine && spot.current) dock(spot.current) }, [mine?.id]) // eslint-disable-line
  useLayoutEffect(() => () => undock(), [])
  // Something was chosen, or the first song was just added: start it once its place is on screen.
  useEffect(() => { const e = start && queue.find(x => x.id === start); if (e && spot.current) { setStart(null); setPick(null); play(e, room, roomName, spot.current) } }, [start, ids]) // eslint-disable-line
  // The player knows the real title; share it, so the queue reads well for everyone.
  useEffect(() => { if (mine && p.title && !p.place && titles.get(mine.id) !== p.title) titles.set(mine.id, p.title) }, [mine?.id, p.title]) // eslint-disable-line
  useEffect(() => () => amb.play('off'), [])

  const add = () => {
    const t = readLink(field.current!.value)
    if (!t) return shake(field.current)
    const e: Entry = { id: uid(), url: t.url, name: me }
    list.push([e]); field.current!.value = ''; feel('success')
    if (queue.length) toast('Added to the queue'); else if (t.embed) setStart(e.id)
  }
  const remove = (e: Entry) => {
    const i = list.toArray().findIndex(x => x.id === e.id)
    if (pick === e.id) setPick(null)
    if (e.id === 'jam') { meta.delete('jam'); toast('Removed for everyone', () => meta.set('jam', e.url)) }
    else if (i >= 0) { list.delete(i); toast('Removed for everyone', () => list.insert(Math.min(i, list.length), [e])) }
  }
  const begin = (e: Entry) => {
    feel('tap')
    if (mine?.id === e.id) { setPick(null); toggle() }
    else if (readLink(e.url)?.embed) { setPick(e.id); setStart(e.id) }
    else setPick(e.id)
  }
  const choose = (s: amb.Sound) => { const n = s === sound ? 'off' : s; setSound(n); amb.play(n); feel('tap') }

  // The frame's place stays put whichever entry is shown, so going from one to the next never rebuilds it.
  const deck = !!track?.embed || !!mine
  return (
    <section className="panel music" aria-label="Music">
      <h3>Music</h3>
      {shown && track && !track.embed && <div className="mu-out"><Mark s={track.service} /><span><b>{track.service} {track.what}</b><small>{track.why}</small></span><a className="btn" href={track.url} target="_blank" rel="noopener noreferrer">Open</a></div>}
      {shown && deck && (
        <div className={'mu-deck ' + ((here ? track : p.track && mine ? p.track : track)?.shape ?? 'video')} hidden={!track?.embed}>
          {here && <Glow p={p} />}
          <div className="mu-screen">
            <div className="mu-slot" ref={spot} />
            {!here && <button className="mu-play" onClick={() => begin(shown)} aria-label={`Play ${nameOf(shown)}`}><span><i /><i /></span></button>}
          </div>
          {track && <div className="mu-now"><Mark s={track.service} /><span><b title={here && p.title ? p.title : nameOf(shown)}>{(here && p.title) || nameOf(shown)}</b><small>{track.service}{here && p.place ? ` · ${p.place.i + 1} of ${p.place.n}` : shown.name ? ` · added by ${shown.name}` : ''}</small></span></div>}
          {here && p.status === 'blocked'
            ? <p className="mu-note">This one can’t play here: it’s either gone, or its owner only allows it on YouTube. <a href={track?.url} target="_blank" rel="noopener noreferrer">Open in {track?.service}</a></p>
            : here && <Controls p={p} />}
          {track?.service === 'Spotify' && <p className="mu-note">Sign in to Spotify in this browser to hear full songs.</p>}
        </div>
      )}
      {queue.length > 0 && (
        <ol className="mu-queue">
          {queue.map(e => {
            const on = mine?.id === e.id, playing = on && p.status === 'playing'
            return (
              <li key={e.id} className={on ? 'on' : ''}>
                <button onClick={() => begin(e)} aria-label={`${playing ? 'Pause' : 'Play'} ${nameOf(e)}`}>{playing ? <span className="mu-bars" aria-hidden="true"><i /><i /><i /></span> : <span className="mu-tri" aria-hidden="true" />}<b>{nameOf(e)}</b></button>
                <button className="icon" aria-label={`Remove ${nameOf(e)}`} title="Remove for everyone" onClick={() => remove(e)}><Icon n="x" s={14} /></button>
              </li>
            )
          })}
        </ol>
      )}
      <form className="mu-add" onSubmit={e => { e.preventDefault(); add() }}><input ref={field} className="input" placeholder={queue.length ? 'Add another link' : 'Paste a YouTube, YouTube Music or Spotify link'} aria-label="Music link" /></form>

      <h4>Ambience</h4>
      <div className="places" role="radiogroup" aria-label="Ambience">
        {amb.SOUNDS.map(s => <button key={s.id} role="radio" aria-checked={sound === s.id} className={`place p-${s.id}` + (sound === s.id ? ' on' : '')} onClick={() => choose(s.id)}><i aria-hidden="true" />{s.name}</button>)}
      </div>
      {sound !== 'off' && <label className="mu-vol"><Icon n="sound" s={15} /><input type="range" min="0" max="1" step="0.02" defaultValue={amb.getLevel()} aria-label="Ambience volume" onChange={e => amb.setLevel(Number(e.target.value))} /></label>}
    </section>
  )
}

/** The player in the corner, while its room isn't on screen. Always in the page, so there's somewhere to move to. */
export function FloatingPlayer() {
  const p = usePlayer(), ref = useRef<HTMLDivElement>(null)
  useEffect(() => { setCorner(ref.current); return () => setCorner(null) }, [])
  return (
    <div className={'mu-float mu-deck' + (p.floating ? ' on ' + (p.track?.shape ?? '') : '')} aria-hidden={!p.floating} inert={!p.floating}>
      {p.floating && <Glow p={p} />}
      <div className="mu-screen"><div className="mu-slot" ref={ref} /></div>
      <div className="mu-now">
        {p.track && <Mark s={p.track.service} />}
        <span><button className="mu-title" onClick={() => go(`room-${p.room}`)} title={`Back to ${p.roomName}`}>{p.title || p.roomName}</button><small>{p.roomName}</small></span>
        <button className="icon" aria-label="Stop the music" title="Stop" onClick={stop}><Icon n="x" s={15} /></button>
      </div>
      {p.floating && p.track && <Controls p={p} />}
    </div>
  )
}
