/* What people just said, under the stage. Goes by itself a few seconds later. */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { captions, canCaption } from './captions'
import type { RoomSession } from './session'
import { SWITCH } from '../lib/feel'

export function Captions({ ses }: { ses: RoomSession }) {
  const [, tick] = useState(0); useEffect(() => { const t = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(t) }, [])
  const now = ses.conn.now(), said = ses.everyone().filter(p => p.cap && now - p.cap.at < 7000 + p.cap.text.length * 50).sort((a, b) => a.cap!.at - b.cap!.at).slice(-3)
  return <div className="caps" role="log" aria-live="polite" aria-label="Captions">{said.map(p => <p key={p.cid}><b>{p.user.name.split(' ')[0]}</b>{p.cap!.text}</p>)}</div>
}
/** In the call's device panel. Yours to turn on: your words, for everyone. */
export function CaptionSwitch({ room }: { room: string }) {
  const on = useSyncExternalStore(captions.subscribe, () => captions.on, () => false), [can, setCan] = useState(false), [keep, setKeep] = useState(captions.keep); useEffect(() => { void canCaption(room).then(setCan) }, [room]); if (!can) return null
  return <div className="cap-set"><label className="set"><span><b>Caption what I say</b><small>By this server’s own speech model. Everyone here sees it</small></span><input type="checkbox" role="switch" {...SWITCH} checked={on} onChange={e => (e.target.checked ? captions.start() : captions.stop())} /></label>{on && <label className="set"><span><b>Keep my words in the notes</b></span><input type="checkbox" role="switch" {...SWITCH} checked={keep} onChange={e => { captions.keep = e.target.checked; setKeep(e.target.checked) }} /></label>}</div>
}
