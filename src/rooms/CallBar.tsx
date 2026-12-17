/*
 * The call bar: a small capsule resting on the dock, on every page, for as long as you're
 * in a call. Who's here on the left, what you're sending on the right. Everything rarer
 * (devices, volumes, reactions) is one tap deeper.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { call, canShare, canShareTab, canSteer, useCall, type Person, type Surface } from './call'
import { Mini } from './Stage'
import { getMe } from './me'
import { Avatar } from '../ui/account'
import { Icon } from '../ui/bits'
import { toast } from '../ui/ui'
import { go } from '../ui/route'
import { feel } from '../lib/feel'
import { linkRoom, liveSpaces, newRoomId, rememberRoom, useAppState } from '../lib/store'
import { roleOf, syncOf, useSync } from '../lib/sync'
import type { Me } from './me'

export const REACTIONS = ['👏', '❤️', '🎉', '👍', '☕']
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

/** Join from anywhere. Without a name yet, or with the door shut, the room page takes over. */
export async function startCall(roomId: string, name: string) {
  const me = getMe()
  rememberRoom(roomId, name)
  if (!me.name || (await call.join(roomId, me)) === 'door') go(`room-${roomId}`)
}

/** M: tap to mute or unmute; hold to talk (or, when your mic is on, to cough). */
function useTalkKey(on: boolean) {
  useEffect(() => {
    if (!on) return
    let at = 0, was = false
    const down = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'm' || e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return
      e.preventDefault()
      if (e.repeat || at) return
      at = Date.now(); was = call.mic; void call.setMic(!was)
    }
    const up = (e: KeyboardEvent) => { if (e.key.toLowerCase() !== 'm' || !at) return; if (Date.now() - at > 350) void call.setMic(was); at = 0 }
    const blur = () => { if (at) { void call.setMic(was); at = 0 } }
    addEventListener('keydown', down); addEventListener('keyup', up); addEventListener('blur', blur)
    return () => { removeEventListener('keydown', down); removeEventListener('keyup', up); removeEventListener('blur', blur) }
  }, [on])
}

/** A teammate starts a call in a shared space: say so once, with a way in. */
function useCallNotices() {
  useSync()
  const s = useAppState()
  const seen = useRef(new Map<string, boolean>())
  useEffect(() => {
    for (const sp of liveSpaces(s)) {
      const sy = sp.shared && sp.roomId ? syncOf(sp.id) : undefined
      if (!sy || sy.conn.status !== 'online') continue
      const who = callersIn(sp.id), had = seen.current.get(sp.id)
      seen.current.set(sp.id, who.length > 0)
      if (had === false && who.length && call.roomId !== sp.roomId) toast(`${who[0].name} started a call in ${sp.name}`, () => void startCall(sp.roomId!, sp.name), 12_000, 'Join')
    }
  })
}
const callersIn = (spaceId: string): Me[] => {
  const sy = syncOf(spaceId), by = new Map<string, Me>()
  sy?.conn.awareness.getStates().forEach((st, cid) => { if (cid !== sy.conn.doc.clientID && st?.call && st.user) by.set(st.user.id, st.user) })
  return [...by.values()]
}

/** In a shared space's header: start a call, or see who's talking and join them. */
export function SpaceCall({ id }: { id: string }) {
  useSync()
  const c = useCall(), s = useAppState()
  const sp = s.spaces.find(x => x.id === id)
  if (!sp?.shared || (c.state !== 'off' && c.roomId === sp.roomId)) return null
  const who = callersIn(id)
  if (!sp.roomId && roleOf(id) === 'viewer') return null
  const join = () => { let rid = sp.roomId; if (!rid) { rid = newRoomId(); linkRoom(id, rid) } void startCall(rid, sp.name) }
  return who.length
    ? <button className="btn live-join" onClick={join}><Stack us={who} />Join call</button>
    : <button className="btn" onClick={join} title="Talk while you work on this board"><Icon n="mic" s={15} />Call</button>
}

export function Stack({ us, max = 3, size = 22 }: { us: Me[]; max?: number; size?: number }) {
  return <span className="stack">{us.slice(0, max).map(u => <Avatar key={u.id} u={u} size={size} />)}{us.length > max && <span className="more">+{us.length - max}</span>}</span>
}

type Panel = null | 'people' | 'react' | 'set' | 'share'

export function CallBar({ route }: { route: string }) {
  const c = useCall()
  const on = c.state === 'on'
  const [panel, setPanel] = useState<Panel>(null)
  const ref = useRef<HTMLDivElement>(null)
  useTalkKey(on)
  useCallNotices()
  useEffect(() => { document.documentElement.classList.toggle('in-call', c.state !== 'off') }, [c.state])
  useEffect(() => { setPanel(null) }, [route, on])
  useEffect(() => { const f = () => setPanel('share'); addEventListener('desk:share', f); return () => removeEventListener('desk:share', f) }, [])
  useEffect(() => {
    if (!panel) return
    const off = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setPanel(null) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setPanel(null) } }
    addEventListener('pointerdown', off, true); addEventListener('keydown', esc, true)
    return () => { removeEventListener('pointerdown', off, true); removeEventListener('keydown', esc, true) }
  }, [panel])
  if (c.state === 'off' || !c.session) return null
  const room = `room-${c.roomId}`, here = route === room
  if (!on) return <div className="callbar joining" role="status"><span className="cb-wait"><i /><i /><i /></span>Joining…<button className="cb" onClick={() => c.leave()}>Cancel</button></div>

  const people = c.people(), me = people.find(p => p.isMe)
  const hands = people.filter(p => p.hand).sort((a, b) => a.hand! - b.hand!)
  const flip = (p: Panel) => { setPanel(panel === p ? null : p); feel('tap') }
  const unread = here ? 0 : c.session.unread
  return (
    <>
      {!here && <Mini onOpen={() => go(room)} />}
      <div className="callbar" ref={ref} role="group" aria-label="Call">
        <button className="cb-who" aria-expanded={panel === 'people'} aria-label={`${people.length} in the call`} onClick={() => flip('people')}>
          <span className="cb-faces">{people.slice(0, 5).map(p => <Face key={p.cid} p={p} />)}{people.length > 5 && <span className="more">+{people.length - 5}</span>}</span>
          {people.length === 1 ? <span className="cb-label">Just you</span> : !here && <span className="cb-label">{c.session.name}</span>}
          {unread > 0 && <span className="cb-badge num" aria-label={`${unread} new messages`}>{Math.min(unread, 99)}</span>}
        </button>
        <span className="cb-line" />
        <button className={'cb mic' + (c.mic ? ' on' : '')} aria-pressed={c.mic} aria-label={c.mic ? 'Mute' : 'Unmute'} title={c.mic ? 'Mute (M)' : 'Unmute (M), or hold M to talk'} onClick={() => { feel('tap'); void c.setMic(!c.mic) }}><Icon n={c.mic ? 'mic' : 'micoff'} s={18} /></button>
        <button className={'cb' + (c.cam ? ' on' : '')} aria-pressed={c.cam} aria-label={c.cam ? 'Turn camera off' : 'Turn camera on'} title={c.cam ? 'Camera off' : 'Camera on'} onClick={() => void c.setCam(!c.cam)}><Icon n={c.cam ? 'cam' : 'camoff'} s={18} /></button>
        {canShare() && <button className={'cb' + (c.sharing ? ' on' : '')} aria-pressed={c.sharing} aria-expanded={panel === 'share'} aria-label={c.sharing ? 'Stop sharing' : 'Share your screen'} title={c.sharing ? 'Stop sharing' : 'Share your screen'} onClick={() => { if (c.sharing) { c.unshare(); setPanel(null) } else flip('share') }}><Icon n="screen" s={18} /></button>}
        <button className={'cb' + (me?.hand ? ' up' : '')} aria-expanded={panel === 'react'} aria-label="React or raise your hand" title="React" onClick={() => flip('react')}>{me?.hand ? '✋' : <Icon n="smile" s={18} />}</button>
        <button className="cb slim" aria-expanded={panel === 'set'} aria-label="Microphone, camera and speaker" title="Devices" onClick={() => flip('set')}><Icon n="sliders" s={17} /></button>
        <button className="cb leave" aria-label="Leave the call" title="Leave" onClick={() => { feel('tap'); c.leave() }}><Icon n="hang" s={18} /></button>

        {!panel && c.needsTap && <Note action="Turn on sound" run={() => c.unblock()}>Your browser paused the sound</Note>}
        {!panel && !c.needsTap && c.mutedHint && <Note action="Unmute" run={() => void c.setMic(true)}>You’re muted</Note>}
        {panel === 'people' && (
          <div className="cb-pop left">
            <ul className="cb-people">{[...hands, ...people.filter(p => !p.hand)].map(p => <Row key={p.cid} p={p} />)}</ul>
            {!here && <button className="rise-row strong" onClick={() => go(room)}><Icon n="note" s={16} />Open {c.session.name}{unread > 0 && <span className="cb-badge num">{unread}</span>}</button>}
            <button className="rise-row" onClick={async () => { const l = `${location.origin}${location.pathname}#${room}`; try { await navigator.clipboard.writeText(l); toast('Link copied') } catch { toast(l, undefined, 10_000) } }}><Icon n="plus" s={16} />Copy invite link</button>
          </div>
        )}
        {panel === 'react' && (
          <div className="cb-pop react">
            {REACTIONS.map(e => <button key={e} className="cb-emo" aria-label={`React ${e}`} onClick={() => { c.react(e); feel('tap') }}>{e}</button>)}
            <span className="cb-line" />
            <button className={'cb-hand' + (me?.hand ? ' on' : '')} aria-pressed={!!me?.hand} onClick={() => { c.raise(!me?.hand); setPanel(null) }}>✋ {me?.hand ? 'Lower hand' : 'Raise hand'}</button>
          </div>
        )}
        {panel === 'share' && <ShareBox done={() => setPanel(null)} />}
        {panel === 'set' && <Devices />}
      </div>
    </>
  )
}

function Note({ children, action, run }: { children: ReactNode; action: string; run: () => void }) {
  return <div className="cb-note" role="status">{children}<button onClick={run}>{action}</button></div>
}

function Face({ p }: { p: Person }) {
  const r = p.react && Date.now() - p.react.t < 2600 ? p.react : null
  return (
    <span className={'av-wrap' + (p.talking ? ' talking' : '') + (p.health !== 'live' ? ' faint' : '')}>
      <Avatar u={p.user} size={28} />
      {p.hand && <span className="cb-up" aria-label="Hand raised">✋</span>}
      {r && <span className="float" key={r.t}>{r.e}</span>}
    </span>
  )
}

function Row({ p }: { p: Person }) {
  const note = p.health === 'lost' ? 'Can’t connect. Their network may need a relay.' : p.health === 'connecting' ? 'Connecting…' : p.call?.screen ? 'Sharing' : p.hand ? 'Hand raised' : ''
  return (
    <li>
      <span className={'av-wrap' + (p.talking ? ' talking' : '')}><Avatar u={p.user} size={30} /></span>
      <span className="who"><b>{p.user.name}{p.isMe ? ' (you)' : ''}</b>{note && <small>{note}</small>}</span>
      {!p.isMe && <input type="range" min="0" max="1" step="0.05" defaultValue={call.volume(p.user.id)} aria-label={`${p.user.name}’s volume`} title="Volume, just for you" onChange={e => call.setVolume(p.user.id, Number(e.target.value))} />}
      <span className={'vchip' + (p.call?.mic ? '' : ' muted')}><Icon n={p.call?.mic ? 'mic' : 'micoff'} s={15} /></span>
    </li>
  )
}

const PICK: { kind: Surface; name: string; note: string; art: ReactNode }[] = [
  { kind: 'browser', name: 'Tab', note: 'One page, with its sound', art: <><rect className="o" x="6" y="7" width="60" height="38" rx="5" /><path className="o" d="M6 18h60M42 7v11" /><path className="f" d="M22 18V11a4 4 0 0 1 4-4h12a4 4 0 0 1 4 4v7h24v22a5 5 0 0 1-5 5H11a5 5 0 0 1-5-5V18z" /></> },
  { kind: 'window', name: 'App window', note: 'One app, nothing else', art: <><rect className="o" x="6" y="6" width="40" height="28" rx="5" /><rect className="f" x="22" y="15" width="44" height="31" rx="5" /><path className="d" d="M28 21h.01M33 21h.01M38 21h.01" /></> },
  { kind: 'monitor', name: 'Whole screen', note: 'Everything you see', art: <><rect className="f" x="8" y="5" width="56" height="35" rx="5" /><path className="o" d="M36 40v7M26 47h20" /></> },
]

/** Choose what kind of thing to share. Which one exactly is always the browser's own question; sites aren't allowed to ask it. */
function ShareBox({ done }: { done: () => void }) {
  const tabs = canShareTab(), name = /firefox/i.test(navigator.userAgent) ? 'Firefox' : 'This browser'
  const first = useRef<HTMLButtonElement>(null)
  useEffect(() => { first.current?.focus({ preventScroll: true }) }, [])
  return (
    <div className="cb-pop share-box" role="dialog" aria-label="Choose what to share">
      <div className="sb-cards">
        {PICK.map(x => {
          const off = x.kind === 'browser' && !tabs
          return (
            <button key={x.kind} ref={x.kind === (tabs ? 'browser' : 'window') ? first : undefined} className="sb-card" disabled={off} onClick={() => { done(); feel('tap'); void call.share(x.kind) }}>
              <svg viewBox="0 0 72 52" aria-hidden="true">{x.art}</svg>
              <b>{x.name}</b><small>{off ? `Not in ${name === 'Firefox' ? name : 'this browser'}` : x.note}</small>
            </button>
          )
        })}
      </div>
      <p className="sb-hint">{canSteer() ? 'Your browser asks which one next.' : `${name} shows windows and screens in one list next.`}{!tabs && ' To share one tab, drag it out into its own window first.'}</p>
    </div>
  )
}

function Devices() {
  const c = useCall()
  const pick = (kind: 'mic' | 'cam' | 'out', type: MediaDeviceKind, label: string) => {
    const list = c.devices.filter(d => d.kind === type)
    if (!list.length || (kind === 'out' && !('setSinkId' in HTMLMediaElement.prototype))) return null
    return (
      <label className="cb-dev"><span>{label}</span>
        <select value={list.some(d => d.deviceId === c.saved[kind]) ? c.saved[kind] : list[0].deviceId} onChange={e => void c.use(kind, e.target.value)}>
          {list.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `${label} ${i + 1}`}</option>)}
        </select>
      </label>
    )
  }
  const all = [pick('mic', 'audioinput', 'Microphone'), pick('cam', 'videoinput', 'Camera'), pick('out', 'audiooutput', 'Speaker')]
  return (
    <div className="cb-pop right">
      {all.every(x => !x) ? <p className="hint">Turn on your mic or camera once to choose which one to use.</p> : all}
      <label className="rise-row toggle"><span>Reduce background noise</span><input type="checkbox" role="switch" checked={c.saved.clean} onChange={e => void c.setClean(e.target.checked)} /></label>
    </div>
  )
}
