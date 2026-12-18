import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import * as Y from 'yjs'
import { getMe, initials, saveMe, type Me } from './me'
import { useCall } from './call'
import { REACTIONS, Stack, startCall } from './CallBar'
import { Music } from './Music'
import { Stage } from './Stage'
import { closeRoom, openRoom, type Door, type Msg, type Peer, type RoomSession } from './session'
import { Icon, lab, shake } from '../ui/bits'
import { setUI, toast } from '../ui/ui'
import { feel } from '../lib/feel'
import { addCard, forgetRoom, getState, rememberRoom, uid } from '../lib/store'
import { go } from '../ui/route'
import { Whiteboard } from './Whiteboard'
import { Glyph, PAGE_COLOR } from '../ui/Glyph'
import { Recap, Sparkle } from '../ui/ai'
import { links, reactionsFor, toggleReaction } from './chat'
import { canSeal, isPrivate } from './sealed'
import { Captions } from './CaptionLine'
import { Wait } from '../ui/States'
import { useAuth } from '../lib/auth'
import { InviteButton } from '../ui/Knock'

interface Res { id: string; url: string; title: string; by: string; name: string; at: number; votes: string[] }
const noop = () => () => {}
const zero = () => 0

/** Hold the room open while this page shows it. A call may keep it open after we go. */
function useRoom(id: string) {
  const [s, setS] = useState<RoomSession | null>(null)
  useEffect(() => {
    const x = openRoom(id)
    x.pages++; x.unread = 0; setS(x)
    return () => { x.pages--; closeRoom(id) }
  }, [id])
  useSyncExternalStore(s ? s.conn.subscribe : noop, s ? s.conn.version : zero)
  return s
}
function useTick(ms = 1000) {
  const [, t] = useState(0)
  useEffect(() => { const i = setInterval(() => t(x => x + 1), ms); return () => clearInterval(i) }, [ms])
}

function Avatar({ u, size = 34 }: { u: Me; size?: number }) {
  return <span className="av" style={{ width: size, height: size, background: lab(u.color), fontSize: size * 0.36 }} aria-hidden="true">{initials(u.name)}</span>
}

// ---------- gates ----------

function NameGate({ id, onDone }: { id: string; onDone: (m: Me) => void }) {
  const [m, setM] = useState(getMe), room = getState().rooms.find(r => r.id === id)?.name
  const ref = useRef<HTMLInputElement>(null)
  return (
    <div className="gate">
      <form className="dialog" onSubmit={e => { e.preventDefault(); if (!m.name.trim()) return shake(ref.current); const x = { ...m, name: m.name.trim().slice(0, 40) }; saveMe(x); onDone(x) }}>
        <p className="gate-eyebrow">{room ? 'You’re walking into' : 'You’re walking into a room'}</p>
        {room && <h2 className="gate-room">{room}</h2>}
        <label className="gate-label" htmlFor="gate-name">Your name, so people know who’s here</label>
        <input ref={ref} id="gate-name" className="input" autoFocus placeholder="Your name" autoComplete="name" value={m.name} onChange={e => setM({ ...m, name: e.target.value })} />
        <div className="fline" style={{ margin: '14px 0 18px' }} role="group" aria-label="Your colour">
          {Array.from({ length: 8 }, (_, i) => (
            <button type="button" key={i} className={'lab' + (m.color === i ? ' on' : '')} aria-label={`Colour ${i + 1}`} aria-pressed={m.color === i} onClick={() => setM({ ...m, color: i })}><i style={{ background: lab(i) }} /></button>
          ))}
        </div>
        <button className="btn primary" style={{ width: '100%', height: 44, justifyContent: 'center' }}>Walk in</button>
        <p className="gate-alt">Have an account? <button type="button" className="linkish" onClick={() => setUI({ account: true })}>Sign in instead</button>, and you’ll walk in as yourself.</p>
      </form>
    </div>
  )
}

function Message({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="gate"><div className="dialog" style={{ textAlign: 'center' }}><h2>{title}</h2><div style={{ color: 'var(--muted)' }}>{children}</div></div></div>
}

// ---------- shared notes: a textarea bound to a Y.Text ----------

/** Other people's carets, drawn over the page. A hidden copy of the text tells us where each one falls. */
function Carets({ ses, text, area }: { ses: RoomSession; text: Y.Text; area: React.RefObject<HTMLTextAreaElement | null> }) {
  const copy = useRef<HTMLDivElement>(null), layer = useRef<HTMLDivElement>(null)
  const others = ses.everyone().filter(p => p.note && p.cid !== ses.conn.doc.clientID)
  const value = text.toString()
  const place = () => {
    const el = area.current, c = copy.current, l = layer.current
    if (!el || !c || !l) return
    c.style.width = `${el.clientWidth}px`
    c.style.left = l.style.left = `${el.offsetLeft}px`
    const node = c.firstChild, box = c.getBoundingClientRect()
    ;[...l.children].forEach((flag, i) => {
      const p = others[i], at = p && Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(p.note), ses.conn.doc)
      const f = flag as HTMLElement
      if (!node || !at) { f.style.display = 'none'; return }
      const g = document.createRange()
      g.setStart(node, Math.min(at.index, value.length)); g.setEnd(node, Math.min(at.index, value.length) + 1)
      const b = g.getClientRects()[0] ?? g.getBoundingClientRect()
      const y = b.top - box.top - el.scrollTop
      f.style.display = y < 8 || y > el.clientHeight - 20 ? 'none' : ''
      f.style.transform = `translate(${b.left - box.left}px, ${y}px)`
    })
  }
  useLayoutEffect(place)
  useEffect(() => { const el = area.current!; el.addEventListener('scroll', place); addEventListener('resize', place); return () => { el.removeEventListener('scroll', place); removeEventListener('resize', place) } })
  if (!others.length) return null
  return (
    <>
      <div className="room-notes caret-copy" ref={copy} aria-hidden="true">{value + '\u200b'}</div>
      <div className="carets" ref={layer} aria-hidden="true">{others.map(p => <span key={p.cid} style={{ '--c': lab(p.user.color) } as CSSProperties}><i>{p.user.name.split(' ')[0]}</i></span>)}</div>
    </>
  )
}

function Notes({ text, ses, onMakeCard }: { text: Y.Text; ses: RoomSession; onMakeCard: (t: string) => void }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const [, bump] = useState(0)
  useEffect(() => {
    const el = ref.current!
    el.value = text.toString()
    let last = el.value
    const onRemote = (e: Y.YTextEvent) => {
      if (e.transaction.origin === 'notes') return
      const map = (i: number) => {
        let p = 0, out = i
        for (const d of e.delta) {
          if (d.retain != null) p += d.retain
          else if (d.insert != null) { if (p < i) out += (d.insert as string).length }
          else if (d.delete != null) { if (p < i) out -= Math.min(d.delete, i - p); p += d.delete }
        }
        return out
      }
      const focused = document.activeElement === el
      const [a, b] = [map(el.selectionStart), map(el.selectionEnd)]
      el.value = last = text.toString()
      if (focused) el.setSelectionRange(a, b)
    }
    const onInput = () => {
      const v = el.value
      let s = 0
      while (s < v.length && s < last.length && v[s] === last[s]) s++
      let e1 = last.length, e2 = v.length
      while (e1 > s && e2 > s && last[e1 - 1] === v[e2 - 1]) { e1--; e2-- }
      text.doc!.transact(() => {
        if (e1 > s) text.delete(s, e1 - s)
        if (e2 > s) text.insert(s, v.slice(s, e2))
      }, 'notes')
      last = v
    }
    // Where we're writing, as a position that stays put while others edit around it.
    let wait: ReturnType<typeof setTimeout> | undefined
    const caret = () => {
      clearTimeout(wait)
      wait = setTimeout(() => ses.conn.awareness.setLocalStateField('note', document.activeElement === el ? Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(text, Math.min(el.selectionEnd, text.length))) : null), 60)
    }
    const evs = ['select', 'keyup', 'pointerup', 'input', 'focus', 'blur']
    evs.forEach(n => el.addEventListener(n, caret))
    text.observe(onRemote)
    el.addEventListener('input', onInput)
    const re = () => bump(x => x + 1)
    text.observe(re)
    return () => { text.unobserve(onRemote); text.unobserve(re); el.removeEventListener('input', onInput); evs.forEach(n => el.removeEventListener(n, caret)); clearTimeout(wait); ses.field('note', null) }
  }, [text, ses])

  // Lists that keep themselves going: Enter continues "- ", "1. " and "[ ] "; an empty item ends the list; Tab indents.
  // Edit the text directly (replace a range, place the caret) and let the input handler sync it.
  const edit = (from: number, to: number, ins: string) => {
    const el = ref.current!, v = el.value
    el.value = v.slice(0, from) + ins + v.slice(to)
    el.setSelectionRange(from + ins.length, from + ins.length)
    el.dispatchEvent(new Event('input'))
  }
  const keys = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget, v = el.value, at = el.selectionStart
    const lineStart = v.lastIndexOf('\n', at - 1) + 1, line = v.slice(lineStart, at)
    if (e.key === 'Tab') {
      e.preventDefault()
      if (!e.shiftKey) { edit(lineStart, lineStart, '  '); el.setSelectionRange(at + 2, at + 2) }
      else if (v.startsWith('  ', lineStart)) { edit(lineStart, lineStart + 2, ''); el.setSelectionRange(at - 2, at - 2) }
      return
    }
    if (e.key !== 'Enter' || e.shiftKey || e.metaKey || e.ctrlKey || el.selectionEnd !== at) return
    const m = line.match(/^(\s*)(- |• |\[[ x]\] |(\d+)\. )(.*)$/)
    if (!m) return
    e.preventDefault()
    if (!m[4].trim()) { edit(lineStart, at, ''); return }
    edit(at, at, '\n' + m[1] + (m[3] ? `${Number(m[3]) + 1}. ` : m[2].startsWith('[') ? '[ ] ' : m[2]))
  }
  const value = text.toString()
  const words = value.trim() ? value.trim().split(/\s+/).length : 0
  const todos = value.split('\n').map(l => l.match(/^\s*\[ \]\s+(.+)$/)?.[1]).filter((x): x is string => !!x)
  return (
    <div className="notes-doc">
      <div className="notes-wrap">
        <textarea ref={ref} className="room-notes" aria-label="Shared notes" placeholder="Start writing…" spellCheck onKeyDown={keys} />
        <Carets ses={ses} text={text} area={ref} />
      </div>
      <div className="notes-foot">
        <span>{words ? `${words} ${words === 1 ? 'word' : 'words'}` : ''}</span>
        {todos.length > 0 && <button className="notes-act" onClick={() => { todos.forEach(onMakeCard); toast(`${todos.length} ${todos.length === 1 ? 'card' : 'cards'} added`) }}>Add {todos.length} to-do{todos.length === 1 ? '' : 's'} as cards</button>}
        {words > 0 && <button className="notes-act" onClick={async () => { try { await navigator.clipboard.writeText(value); toast('Copied') } catch { toast('Couldn’t copy') } }}>Copy</button>}
      </div>
    </div>
  )
}

// ---------- the room ----------

export default function RoomPage({ id }: { id: string }) {
  // Signed in, you are your account: no door to name yourself at. Follows sign-in as it happens.
  const auth = useAuth(), [guest, setGuest] = useState<Me | null>(() => { const m = getMe(); return m.name ? m : null })
  const me: Me | null = auth ? { id: auth.user.id, name: auth.user.name, color: auth.user.color } : guest, setMe = setGuest
  if (isPrivate(id) && (!canSeal() || !/^priv-[a-z0-9]+\.[\w-]{43}$/.test(id))) return <Message title={canSeal() ? 'This link isn’t whole' : 'Private rooms need a secure address'}>{canSeal() ? 'The key is the part after the dot, and some of it is missing. Ask for the link again.' : 'Open Desk over https.'}</Message>
  if (!me) return <NameGate id={id} onDone={setMe} />
  return <Room id={id} me={me} />
}

function Room({ id, me }: { id: string; me: Me }) {
  const signedIn = !!useAuth()
  const ses = useRoom(id)
  const voice = useCall()
  useTick()
  const [hidden, setHidden] = useState<Set<number>>(new Set())
  const [tab, setTab] = useState<'notes' | 'board'>('notes')
  const [recap, setRecap] = useState(false)
  useEffect(() => { ses?.enter(me) }, [ses, me])
  const conn = ses?.conn, ready = !!ses?.ready, member = !!ses?.member, name = ses?.name ?? 'Room'
  useEffect(() => { if (ready && member) rememberRoom(id, name) }, [ready, member, name, id])

  if (!ses || !conn) return null
  const { doc, awareness: a } = conn, { meta, allowed, door, solo } = ses
  const T = ses.timer(), tm = doc.getMap<unknown>('timer')
  const now = conn.now(), left = T.endAt ? T.endAt - now : T.left
  const muteInFocus = meta.get('muteInFocus') !== false
  if (!ready) return <Wait shape="room" label="Opening the door" />
  if (!member && door === 'closed') return <Message title="The door is closed"><p>Ask someone inside to open it.</p><button className="btn" onClick={() => { forgetRoom(id); go('desk') }}>Back to my desk</button></Message>
  if (!member && door === 'knock') return <Message title="Knock, knock…"><p>We've let the people in <b>{name}</b> know you're here.</p><span className="knock-dots" aria-hidden="true"><i /><i /><i /></span></Message>
  if (!member) return <Wait shape="room" label="Walking in" />

  const everyone = ses.people()
  const peers = everyone.filter(p => allowed.get(p.user.id))
  const knockers = everyone.filter(p => p.knocking && !allowed.get(p.user.id) && !hidden.has(p.cid))
  const talking = (p: Peer) => !!p.call && voice.roomId === id && voice.talking.has(p.cid)
  const focusing = T.mode === 'focus' && !!T.endAt
  const total = (T.mode === 'focus' ? T.focusMin : T.breakMin) * 60000
  const frac = Math.min(1, Math.max(0, left / total))
  const fmt = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` }
  const set = (k: string, v: unknown) => meta.set(k, v)
  const link = `${location.origin}${location.pathname}#room-${id}`

  const timerToggle = () => doc.transact(() => {
    if (T.endAt) { tm.set('left', T.endAt - conn.now()); tm.set('endAt', null) } else tm.set('endAt', conn.now() + left)
  })
  const timerReset = () => doc.transact(() => { tm.set('mode', 'focus'); tm.set('endAt', null); tm.set('left', T.focusMin * 60000) })
  const timerPreset = () => {
    if (T.endAt) return
    const [f, b] = T.focusMin === 25 ? [50, 10] : T.focusMin === 50 ? [15, 3] : [25, 5]
    doc.transact(() => { tm.set('focusMin', f); tm.set('breakMin', b); tm.set('mode', 'focus'); tm.set('left', f * 60000) })
  }
  const react = (e: string) => a.setLocalStateField('react', { e, t: Date.now() })
  const roomSpace = () => getState().spaces.find(x => x.roomId === id && !x.archivedAt)
  const makeCard = (t: string) => addCard({ title: t.split('\n')[0].slice(0, 200), spaceId: roomSpace()?.id ?? null })

  return (
    <div className="room">
      <div className="room-top">
        <Glyph kind="rooms" color={PAGE_COLOR.rooms} size={36} className="arrive live" />
        <input className="room-name" aria-label="Room name" value={name} size={Math.max(6, name.length)} onChange={e => set('name', e.target.value.slice(0, 60))} onBlur={e => { if (!e.target.value.trim()) set('name', 'Room') }} />
        {isPrivate(id) && <span className="badge sealed" title="Locked in your browser. Only people with the whole link can read it; not even this server can. Lose the link and it can’t be opened again."><Icon n="keys" s={13} />Private</span>}
        {!solo && conn.status !== 'online' && <span className="sub" role="status" style={{ margin: 0 }}>Reconnecting…</span>}
        <span className="grow" />
        <button className="btn" onClick={async () => {
          const but = door === 'closed' ? '. The door is closed, so open it when you’re ready.' : door === 'knock' ? '. They’ll knock first.' : ''
          try { await navigator.clipboard.writeText(link); toast(`Link copied${but}`) } catch { toast(link, undefined, 10000) }
        }}><Icon n="plus" s={15} />Invite</button>
        {!solo && <JoinCall id={id} name={name} peers={peers} />}
      </div>
      {knockers.map(k => (
        <div className="banner knock" key={k.cid}>
          <Avatar u={k.user} size={26} /><span><b>{k.user.name}</b> is knocking</span>
          <button className="btn primary" onClick={() => allowed.set(k.user.id, true)}>Let in</button>
          <button className="btn ghost" onClick={() => setHidden(new Set([...hidden, k.cid]))}>Not now</button>
        </div>
      ))}
      {ses.checkin && (
        <div className="banner">
          <span>Focus block done. Did you finish “{ses.checkin}”?</span>
          <button className="btn primary" onClick={() => { a.setLocalStateField('goal', ''); ses.checkin = null; conn.bump(); toast('Logged') }}>Yes</button>
          <button className="btn ghost" onClick={() => { ses.checkin = null; conn.bump(); toast('Carried over') }}>Not yet</button>
        </div>
      )}

      <div className="room-grid">
        <div className="room-main">
          {voice.roomId === id && <Stage />}
          <Captions ses={ses} />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div className="seg" role="tablist" aria-label="Room canvas">
            <button role="tab" aria-selected={tab === 'notes'} className={tab === 'notes' ? 'on' : ''} onClick={() => setTab('notes')}><Icon n="note" s={15} />Notes</button>
            <button role="tab" aria-selected={tab === 'board'} className={tab === 'board' ? 'on' : ''} onClick={() => setTab('board')}><Icon n="board" s={15} />Whiteboard</button>
          </div>
          {tab === 'notes' && !isPrivate(id) && <button className="btn ghost ai-btn" onClick={() => setRecap(true)} title="Sends this room's notes and chat to Claude"><Sparkle />Recap</button>}
          </div>
          {recap && <Recap notes={doc.getText('notes').toString()} chat={doc.getArray<Msg>('chat').toArray().slice(-80)} spaceId={getState().spaces.find(x => x.roomId === id && !x.archivedAt)?.id ?? null}
            onAppend={t => { const tx = doc.getText('notes'); tx.insert(tx.length, t) }} onClose={() => setRecap(false)} />}
          {tab === 'notes'
            ? <section className="panel notes-panel"><Notes text={doc.getText('notes')} ses={ses} onMakeCard={makeCard} /></section>
            : <section className="panel wb-panel"><Whiteboard conn={conn} me={me} onMakeCard={t => { makeCard(t); toast(`Card added to ${roomSpace() ? roomSpace()!.name : 'your inbox'}`) }} /></section>}
        </div>
        <div className="room-side">
          <section className={'panel timer-panel' + (focusing ? ' focusing' : '')} aria-label="Shared timer">
            <div className="big-ring">
              <svg viewBox="0 0 120 120" aria-hidden="true">
                <circle cx="60" cy="60" r="52" fill="none" stroke="var(--sunken)" strokeWidth="8" />
                <circle cx="60" cy="60" r="52" fill="none" stroke={T.mode === 'focus' ? 'var(--butter)' : 'var(--sage)'} strokeWidth="8" strokeLinecap="round" strokeDasharray="326.7" strokeDashoffset={(326.7 * (1 - frac)).toFixed(1)} transform="rotate(-90 60 60)" style={{ transition: 'stroke-dashoffset 1s linear' }} />
              </svg>
              <div><b className="num">{fmt(left)}</b><button className="lbl" onClick={timerPreset} title={T.endAt ? '' : 'Change length'}>{T.mode === 'focus' ? `Focus · ${T.focusMin} min` : 'Break · talk freely'}</button></div>
            </div>
            <div className="row-c">
              <button className="btn primary" onClick={timerToggle}><Icon n={T.endAt ? 'pause' : 'play'} s={15} />{T.endAt ? 'Pause' : T.left < total ? 'Resume' : 'Start together'}</button>
              {(T.endAt || T.left < total) && <button className="btn ghost" onClick={timerReset}><Icon n="reset" s={15} />Reset</button>}
            </div>
            <Goal conn={conn} />
            <label className="tog"><input type="checkbox" checked={muteInFocus} onChange={e => set('muteInFocus', e.target.checked)} /> Mute during focus</label>
          </section>
          <section className="panel" aria-label="People">
            <h3>Here now <span className="c num">{peers.length}</span><DoorControl door={door} knocking={knockers.length > 0} set={d => set('door', d)} />{signedIn && !isPrivate(id) && <InviteButton room={id} name={name} />}</h3>
            <ul className="people">
              {peers.map(p => {
                const lamp = focusing && !p.away
                const coffee = p.coffee && p.coffee > now
                const r = p.react && now - p.react.t < 2600 ? p.react.e : null
                return (
                  <li key={p.user.id} className={(lamp ? 'lamp ' : '') + (p.away && !p.call ? 'away' : '')}>
                    <span className={'av-wrap' + (talking(p) ? ' talking' : '')}>
                      <Avatar u={p.user} />
                      {r && <span className="float" key={p.react!.t}>{r}</span>}
                      {coffee && <span className="cup" title="On a coffee break">☕</span>}
                    </span>
                    <span className="who">
                      <b>{p.user.name}{p.user.id === me.id ? ' (you)' : ''}</b>
                      <small>{p.hand ? '✋ Hand raised' : p.away && !p.call ? 'Away' : p.goal ? p.goal : lamp ? 'Focusing' : 'Here'}</small>
                    </span>
                    {p.call && <span className={'vchip' + (p.call.mic ? '' : ' muted')} title={p.call.mic ? 'In the call' : 'In the call, muted'}><Icon n={p.call.mic ? 'mic' : 'micoff'} s={15} /></span>}
                  </li>
                )
              })}
            </ul>
            <div className="reacts" role="group" aria-label="Reactions">
              {REACTIONS.map(e => <button key={e} className="icon" aria-label={`React ${e}`} onClick={() => react(e)}>{e}</button>)}
            </div>
          </section>
          <Chat ses={ses} me={me} />
          <Shelf doc={doc} me={me} />
          <Music doc={doc} room={id} roomName={name} me={me.name} />
        </div>
      </div>
    </div>
  )
}

function Goal({ conn }: { conn: RoomSession['conn'] }) {
  const goal = (conn.awareness.getLocalState()?.goal as string) ?? ''
  const [v, setV] = useState(goal)
  return (
    <form className="room-goal" onSubmit={e => { e.preventDefault(); conn.awareness.setLocalStateField('goal', v.trim().slice(0, 80)); (document.activeElement as HTMLElement)?.blur(); if (v.trim()) toast('Goal set') }}>
      <input className="input" value={v} onChange={e => setV(e.target.value)} placeholder="This block’s goal" aria-label="Your goal for this focus block" />
    </form>
  )
}

const DOORS: { d: Door; name: string; note: string }[] = [
  { d: 'open', name: 'Open', note: 'Anyone with the link walks in' },
  { d: 'knock', name: 'Knock first', note: 'You let each person in' },
  { d: 'closed', name: 'Closed', note: 'No one new can come in' },
]
/** A door that really opens: wide, ajar or shut, with the room's light behind it. */
const DoorArt = ({ d, big }: { d: Door; big?: boolean }) => <span className={`door ${d}${big ? ' big' : ''}`} aria-hidden="true"><i /></span>

/** Who can come in. It sits with the people, because that's who it's about. */
function DoorControl({ door, knocking, set }: { door: Door; knocking: boolean; set: (d: Door) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const off = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); ref.current?.querySelector('button')?.focus() } }
    addEventListener('pointerdown', off, true); addEventListener('keydown', esc, true)
    return () => { removeEventListener('pointerdown', off, true); removeEventListener('keydown', esc, true) }
  }, [open])
  const now = DOORS.find(x => x.d === door)!
  return (
    <span className="door-wrap" ref={ref}>
      <button className={'door-btn' + (knocking ? ' knocking' : '')} aria-expanded={open} aria-label={`Door: ${now.name}. ${now.note}`} title={now.note} onClick={() => setOpen(!open)}><DoorArt d={door} />{now.name}</button>
      {open && (
        <div className="door-pop" role="radiogroup" aria-label="Who can come in">
          {DOORS.map(x => (
            <button key={x.d} role="radio" aria-checked={door === x.d} aria-label={`${x.name}. ${x.note}`} className={'sb-card' + (door === x.d ? ' on' : '')} onClick={() => { set(x.d); feel('tap'); setTimeout(() => setOpen(false), 260) }}>
              <DoorArt d={x.d} big /><b>{x.name}</b><small>{x.note}</small>
            </button>
          ))}
        </div>
      )}
    </span>
  )
}

/** One button. Who's already talking is on it, so joining is an easy decision. */
function JoinCall({ id, name, peers }: { id: string; name: string; peers: Peer[] }) {
  const c = useCall()
  if (c.state !== 'off' && c.roomId === id) return null
  const on = peers.filter(p => p.call), shows = on.find(p => p.call!.screen)
  return (
    <>
      {shows && <span className="sub" style={{ margin: 0 }}>{shows.user.name} is sharing their screen</span>}
      <button className="btn primary" onClick={() => void startCall(id, name)}>{on.length ? <Stack us={on.map(p => p.user)} /> : <Icon n="mic" s={15} />}{on.length ? 'Join call' : 'Start a call'}</button>
    </>
  )
}

function Text({ t }: { t: string }) {
  return <>{links(t).map((x, i) => (x.url ? <a key={i} href={x.url} target="_blank" rel="noopener noreferrer">{x.text}</a> : x.text))}</>
}

function Chat({ ses, me }: { ses: RoomSession; me: Me }) {
  const { conn } = ses, doc = conn.doc
  const chat = doc.getArray<Msg>('chat'), reacts = doc.getMap<number>('chatReacts')
  const list = chat.toArray().slice(-80)
  const box = useRef<HTMLDivElement>(null)
  const [v, setV] = useState('')
  const typed = useRef(0)
  useEffect(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight }, [list.length])
  const send = () => {
    const t = v.trim()
    if (!t) return
    ses.field('typing', 0); typed.current = 0
    if (t === '/coffee') { conn.awareness.setLocalStateField('coffee', Date.now() + 15 * 60000); toast('☕ Back in 15'); setV(''); return }
    doc.transact(() => {
      chat.push([{ id: uid(), by: me.id, name: me.name, color: me.color, text: t.slice(0, 1000), at: Date.now() }])
      if (chat.length > 500) chat.delete(0, chat.length - 500)
    })
    if (/\bthank(s| you)\b/i.test(t)) conn.awareness.setLocalStateField('react', { e: '❤️', t: Date.now() })
    setV('')
  }
  // "Typing" lasts a few seconds past the last key, and is sent at most every two.
  const type = (t: string) => { setV(t); if (t.trim() && Date.now() - typed.current > 2000) { typed.current = Date.now(); ses.field('typing', conn.now()) } }
  const busy = ses.people().filter(p => p.user.id !== me.id && p.typing && conn.now() - p.typing < 4000).map(p => p.user.name.split(' ')[0])
  return (
    <section className="panel" aria-label="Chat">
      <h3>Chat</h3>
      <div className="chat" ref={box} aria-live="polite">
        {list.map((m, i) => {
          const rs = reactionsFor(reacts, m.id)
          return (
            <div key={m.id} className="msg">
              {list[i - 1]?.by !== m.by && <b style={{ color: lab(m.color) }}>{m.name}</b>}
              <span className="msg-t"><Text t={m.text} /></span>
              {rs.length > 0 && <span className="msg-rs">{rs.map(([e, who]) => <button key={e} className={who.includes(me.id) ? 'on' : ''} aria-pressed={who.includes(me.id)} onClick={() => toggleReaction(reacts, m.id, e, me.id)}>{e}<span className="num">{who.length}</span></button>)}</span>}
              <span className="msg-add">{['👍', '❤️', '😂', '👀'].map(e => <button key={e} aria-label={`React ${e}`} onClick={() => toggleReaction(reacts, m.id, e, me.id)}>{e}</button>)}</span>
            </div>
          )
        })}
        {!list.length && <p className="hint">Say hi</p>}
      </div>
      <p className="typing" aria-live="polite">{busy.length > 0 && <><span className="cb-wait"><i /><i /><i /></span>{busy.length > 2 ? 'Several people are' : busy.join(' and ') + (busy.length > 1 ? ' are' : ' is')} typing</>}</p>
      <form onSubmit={e => { e.preventDefault(); send() }}><input className="input" value={v} onChange={e => type(e.target.value)} placeholder="Message the room" aria-label="Message" /></form>
    </section>
  )
}

function Shelf({ doc, me }: { doc: Y.Doc; me: Me }) {
  const shelf = doc.getMap<Res>('shelf')
  const items = [...shelf.values()].sort((a, b) => b.votes.length - a.votes.length || b.at - a.at)
  const ref = useRef<HTMLInputElement>(null)
  const add = (raw: string) => {
    let u: URL
    try { u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); if (!u.hostname.includes('.')) throw 0 } catch { return shake(ref.current) }
    const title = (u.hostname.replace(/^www\./, '') + decodeURIComponent(u.pathname).replace(/\/$/, '')).slice(0, 70)
    const r: Res = { id: uid(), url: u.href, title, by: me.id, name: me.name, at: Date.now(), votes: [] }
    shelf.set(r.id, r)
    ref.current!.value = ''
  }
  return (
    <section className="panel" aria-label="Resource shelf">
      <h3>Resource shelf <span className="c num">{items.length || ''}</span></h3>
      <form onSubmit={e => { e.preventDefault(); add(ref.current!.value.trim()) }}><input ref={ref} className="input" placeholder="Paste a link" aria-label="Link to share" /></form>
      <ul className="shelf">
        {items.map(r => {
          const mine = r.votes.includes(me.id)
          return (
            <li key={r.id}>
              <button className={'vote' + (mine ? ' on' : '')} aria-pressed={mine} aria-label="Upvote" onClick={() => shelf.set(r.id, { ...r, votes: mine ? r.votes.filter(x => x !== me.id) : [...r.votes, me.id] })}>▲ <span className="num">{r.votes.length}</span></button>
              <a href={r.url} target="_blank" rel="noopener noreferrer">{r.title}<small>{r.name}</small></a>
              {r.by === me.id && <button className="icon" aria-label="Remove" onClick={() => shelf.delete(r.id)}><Icon n="x" s={14} /></button>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
