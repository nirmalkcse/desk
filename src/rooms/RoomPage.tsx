import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type * as Y from 'yjs'
import { RoomConn } from './conn'
import { Voice } from './voice'
import { getMe, initials, saveMe, type Me } from './me'
import * as amb from './ambience'
import { Icon, lab, shake } from '../ui/bits'
import { sounds, toast } from '../ui/ui'
import { forgetRoom, getState, logFocus, rememberRoom, uid } from '../lib/store'
import { go } from '../ui/route'
import { Whiteboard } from './Whiteboard'
import { Glyph, PAGE_COLOR } from '../ui/Glyph'
import { addCard } from '../lib/store'
import { Recap, Sparkle } from '../ui/ai'
import { notify } from '../lib/desktop'

interface Msg { id: string; by: string; name: string; color: number; text: string; at: number }
interface Res { id: string; url: string; title: string; by: string; name: string; at: number; votes: string[] }
interface Peer { cid: number; user: Me; goal?: string; away?: boolean; voice?: boolean; mic?: boolean; knocking?: boolean; react?: { e: string; t: number }; coffee?: number }
type Door = 'open' | 'knock' | 'closed'

const noop = () => () => {}
const zero = () => 0
const REACTIONS = ['👏', '❤️', '🎉', '👍', '☕']

function useConn(id: string) {
  const [c, setC] = useState<RoomConn | null>(null)
  useEffect(() => { const x = new RoomConn(id, null, false); void x.restore(`room:${id}`).then(() => x.start()); setC(x); return () => x.destroy() }, [id])
  useSyncExternalStore(c ? c.subscribe : noop, c ? c.version : zero)
  return c
}
function useTick(ms = 1000) {
  const [, t] = useState(0)
  useEffect(() => { const i = setInterval(() => t(x => x + 1), ms); return () => clearInterval(i) }, [ms])
}

function Avatar({ u, size = 34 }: { u: Me; size?: number }) {
  return <span className="av" style={{ width: size, height: size, background: lab(u.color), fontSize: size * 0.36 }} aria-hidden="true">{initials(u.name)}</span>
}

// ---------- gates ----------

function NameGate({ onDone }: { onDone: (m: Me) => void }) {
  const [m, setM] = useState(getMe)
  const ref = useRef<HTMLInputElement>(null)
  return (
    <div className="gate">
      <form className="dialog" onSubmit={e => { e.preventDefault(); if (!m.name.trim()) return shake(ref.current); const x = { ...m, name: m.name.trim().slice(0, 40) }; saveMe(x); onDone(x) }}>
        <h2>Join the room as…</h2>
        <input ref={ref} className="input" autoFocus placeholder="Your name" aria-label="Your name" value={m.name} onChange={e => setM({ ...m, name: e.target.value })} />
        <div className="fline" style={{ margin: '14px 0 18px' }} role="group" aria-label="Your colour">
          {Array.from({ length: 8 }, (_, i) => (
            <button type="button" key={i} className={'lab' + (m.color === i ? ' on' : '')} aria-label={`Colour ${i + 1}`} aria-pressed={m.color === i} onClick={() => setM({ ...m, color: i })}><i style={{ background: lab(i) }} /></button>
          ))}
        </div>
        <button className="btn primary" style={{ width: '100%', height: 44, justifyContent: 'center' }}>Walk in</button>
      </form>
    </div>
  )
}

function Message({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="gate"><div className="dialog" style={{ textAlign: 'center' }}><h2>{title}</h2><div style={{ color: 'var(--muted)' }}>{children}</div></div></div>
}

// ---------- shared notes: a textarea bound to a Y.Text ----------

function Notes({ text, onMakeCard }: { text: Y.Text; onMakeCard: (t: string) => void }) {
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
    text.observe(onRemote)
    el.addEventListener('input', onInput)
    const re = () => bump(x => x + 1)
    text.observe(re)
    return () => { text.unobserve(onRemote); text.unobserve(re); el.removeEventListener('input', onInput) }
  }, [text])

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
      <textarea ref={ref} className="room-notes" aria-label="Shared notes" placeholder="Start writing…" spellCheck onKeyDown={keys} />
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
  const [me, setMe] = useState<Me | null>(() => { const m = getMe(); return m.name ? m : null })
  if (!me) return <NameGate onDone={setMe} />
  return <Room id={id} me={me} />
}

function Room({ id, me }: { id: string; me: Me }) {
  const conn = useConn(id)
  const voice = useMemo(() => new Voice(), [id])
  useSyncExternalStore(voice.subscribe, voice.version)
  useEffect(() => () => voice.leave(), [voice])
  useTick()
  const [hidden, setHidden] = useState<Set<number>>(new Set())
  const [checkin, setCheckin] = useState<string | null>(null)
  const [sound, setSound] = useState<amb.Sound>('off')
  const [tab, setTab] = useState<'notes' | 'board'>('notes')
  const [recap, setRecap] = useState(false)
  const prev = useRef({ round: -1, focusRunning: false })

  const doc = conn?.doc
  const meta = doc?.getMap<unknown>('meta')
  const allowed = doc?.getMap<boolean>('allowed')
  // On its own (no server): the room opens on this device; voice and other people wait for the server.
  const solo = conn?.status === 'offline' && !conn?.synced
  const ready = !!conn?.synced || solo
  const member = !!allowed?.get(me.id)
  const door = (meta?.get('door') as Door) ?? 'open'

  // First person in sets the room up; with the door open, everyone else is let in.
  useEffect(() => {
    if (!ready || !doc || !meta || !allowed) return
    doc.transact(() => {
      if (!meta.get('createdAt')) {
        meta.set('createdAt', Date.now())
        meta.set('name', getState().rooms.find(r => r.id === id)?.name ?? 'New room')
        meta.set('door', 'open'); meta.set('muteInFocus', true)
        const t = doc.getMap('timer')
        t.set('mode', 'focus'); t.set('endAt', null); t.set('left', 25 * 60000); t.set('focusMin', 25); t.set('breakMin', 5); t.set('round', 0)
      }
      if (meta.get('door') === 'open' && !allowed.get(me.id)) allowed.set(me.id, true)
    })
  }, [ready, door]) // eslint-disable-line

  // Presence.
  useEffect(() => {
    if (!conn) return
    const a = conn.awareness
    a.setLocalState({ ...(a.getLocalState() ?? {}), user: me, knocking: !member && door === 'knock', away: document.hidden })
    const vis = () => a.setLocalStateField('away', document.hidden)
    document.addEventListener('visibilitychange', vis)
    return () => document.removeEventListener('visibilitychange', vis)
  }, [conn, member, door, me])

  // Voice status travels with presence, so everyone sees who's in voice instantly, even outside it.
  useEffect(() => {
    if (!conn) return
    conn.awareness.setLocalStateField('voice', voice.state === 'on')
    conn.awareness.setLocalStateField('mic', voice.state === 'on' && voice.mic)
  }, [conn, voice.state, voice.mic, member])

  const name = (meta?.get('name') as string) ?? 'Room'
  useEffect(() => { if (ready && member) rememberRoom(id, name) }, [ready, member, name, id])

  // Ambience lowers itself while anyone else speaks.
  useEffect(() => { amb.duck([...voice.speaking].some(x => x !== me.id)) })
  useEffect(() => () => amb.play('off'), [])

  // ----- shared timer -----
  const tm = doc?.getMap<unknown>('timer')
  const T = {
    mode: (tm?.get('mode') as 'focus' | 'break') ?? 'focus', endAt: (tm?.get('endAt') as number | null) ?? null,
    left: (tm?.get('left') as number) ?? 25 * 60000, focusMin: (tm?.get('focusMin') as number) ?? 25,
    breakMin: (tm?.get('breakMin') as number) ?? 5, round: (tm?.get('round') as number) ?? 0,
  }
  const now = conn?.now() ?? Date.now()
  const left = T.endAt ? T.endAt - now : T.left
  const peersAll: Peer[] = conn ? [...conn.awareness.getStates()].filter(([, s]) => s?.user).map(([cid, s]) => ({ cid, ...(s as Omit<Peer, 'cid'>) })) : []
  const leader = peersAll.length ? Math.min(...peersAll.map(p => p.cid)) === doc?.clientID : false
  const muteInFocus = meta?.get('muteInFocus') !== false

  useEffect(() => {
    if (!tm || !doc || !ready) return
    // One client (the lowest id present) advances the timer, so it moves exactly once.
    if (T.endAt && left <= 0 && leader) doc.transact(() => {
      if (T.mode === 'focus') { tm.set('mode', 'break'); tm.set('endAt', now + T.breakMin * 60000); tm.set('round', T.round + 1) }
      else { tm.set('mode', 'focus'); tm.set('endAt', null); tm.set('left', T.focusMin * 60000) }
    })
    const p = prev.current
    if (p.round >= 0 && T.round > p.round && T.mode === 'break') {
      logFocus(T.focusMin)
      notify('Focus block done', `${T.breakMin}-minute break in ${(meta?.get('name') as string) ?? 'the room'}.`)
      if (getState().prefs.sound) sounds.chime()
      const goal = conn?.awareness.getLocalState()?.goal as string | undefined
      if (goal) setCheckin(goal); else toast(`Break · ${T.breakMin} min`)
    }
    const focusRunning = T.mode === 'focus' && !!T.endAt
    if (focusRunning && !p.focusRunning && p.round >= 0 && muteInFocus && voice.mic) { voice.setMic(false); toast('Mics muted') }
    prev.current = { round: T.round, focusRunning }
  })

  if (!conn) return null
  if (!ready) return <div className="calm" style={{ paddingTop: '20vh' }}>Opening the door…</div>
  if (!member && door === 'closed') return <Message title="The door is closed"><p>Ask someone inside to open it.</p><button className="btn" onClick={() => { forgetRoom(id); go('desk') }}>Back to my desk</button></Message>
  if (!member && door === 'knock') return <Message title="Knock, knock…"><p>We've let the people in <b>{name}</b> know you're here.</p><span className="knock-dots" aria-hidden="true"><i /><i /><i /></span></Message>
  if (!member) return <div className="calm" style={{ paddingTop: '20vh' }}>Walking in…</div>

  const a = conn.awareness
  const byUser = new Map<string, Peer>()
  peersAll.forEach(p => { const q = byUser.get(p.user.id); if (!q || (q.away && !p.away)) byUser.set(p.user.id, p) })
  const peers = [...byUser.values()].filter(p => allowed!.get(p.user.id))
  const knockers = [...byUser.values()].filter(p => p.knocking && !allowed!.get(p.user.id) && !hidden.has(p.cid))
  const focusing = T.mode === 'focus' && !!T.endAt
  const total = (T.mode === 'focus' ? T.focusMin : T.breakMin) * 60000
  const frac = Math.min(1, Math.max(0, left / total))
  const fmt = (ms: number) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` }
  const set = (k: string, v: unknown) => meta!.set(k, v)
  const link = `${location.origin}${location.pathname}#room-${id}`

  const timerToggle = () => doc!.transact(() => {
    if (T.endAt) { tm!.set('left', T.endAt - conn.now()); tm!.set('endAt', null) } else tm!.set('endAt', conn.now() + left)
  })
  const timerReset = () => doc!.transact(() => { tm!.set('mode', 'focus'); tm!.set('endAt', null); tm!.set('left', T.focusMin * 60000) })
  const timerPreset = () => {
    if (T.endAt) return
    const [f, b] = T.focusMin === 25 ? [50, 10] : T.focusMin === 50 ? [15, 3] : [25, 5]
    doc!.transact(() => { tm!.set('focusMin', f); tm!.set('breakMin', b); tm!.set('mode', 'focus'); tm!.set('left', f * 60000) })
  }
  const react = (e: string) => a.setLocalStateField('react', { e, t: Date.now() })
  const roomSpace = () => getState().spaces.find(x => x.roomId === id && !x.archivedAt)
  const makeCard = (t: string) => addCard({ title: t.split('\n')[0].slice(0, 200), spaceId: roomSpace()?.id ?? null })

  return (
    <div className="room">
      <div className="room-top">
        <Glyph kind="rooms" color={PAGE_COLOR.rooms} size={36} className="arrive live" />
        <input className="room-name" aria-label="Room name" value={name} size={Math.max(6, name.length)} onChange={e => set('name', e.target.value.slice(0, 60))} onBlur={e => { if (!e.target.value.trim()) set('name', 'Room') }} />
        {!solo && <span className={'live-dot ' + conn.status} title={conn.status === 'online' ? 'Connected' : 'Reconnecting…'} />}
        <div className="seg" role="radiogroup" aria-label="Door">
          {(['open', 'knock', 'closed'] as Door[]).map(d => (
            <button key={d} role="radio" aria-checked={door === d} className={door === d ? 'on' : ''} onClick={() => set('door', d)} title={d === 'open' ? 'Anyone with the link walks in' : d === 'knock' ? 'Newcomers knock and someone lets them in' : 'No one new can come in'}>
              {d === 'open' ? 'Open' : d === 'knock' ? 'Knock' : 'Closed'}
            </button>
          ))}
        </div>
        <button className="btn" onClick={async () => { try { await navigator.clipboard.writeText(link); toast('Link copied') } catch { toast(link, undefined, 10000) } }}><Icon n="plus" s={15} />Invite</button>
        <span className="grow" />
        {!solo && <VoiceBar voice={voice} id={id} me={me} />}
      </div>
      {voice.state === 'error' && <div className="banner err">{voice.error}<button className="btn ghost" onClick={() => voice.leave()}>Dismiss</button></div>}
      {voice.needsAudioTap && <div className="banner">Your browser paused voice audio.<button className="btn primary" onClick={() => voice.startAudio()}>Turn on audio</button></div>}
      {knockers.map(k => (
        <div className="banner knock" key={k.cid}>
          <Avatar u={k.user} size={26} /><span><b>{k.user.name}</b> is knocking</span>
          <button className="btn primary" onClick={() => allowed!.set(k.user.id, true)}>Let in</button>
          <button className="btn ghost" onClick={() => setHidden(new Set([...hidden, k.cid]))}>Not now</button>
        </div>
      ))}
      {checkin && (
        <div className="banner">
          <span>Focus block done. Did you finish “{checkin}”?</span>
          <button className="btn primary" onClick={() => { a.setLocalStateField('goal', ''); setCheckin(null); toast('Logged') }}>Yes</button>
          <button className="btn ghost" onClick={() => { setCheckin(null); toast('Carried over') }}>Not yet</button>
        </div>
      )}

      <div className="room-grid">
        <div className="room-main">
          {voice.screen && <Screen voice={voice} peers={peers} />}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div className="seg" role="tablist" aria-label="Room canvas">
            <button role="tab" aria-selected={tab === 'notes'} className={tab === 'notes' ? 'on' : ''} onClick={() => setTab('notes')}><Icon n="note" s={15} />Notes</button>
            <button role="tab" aria-selected={tab === 'board'} className={tab === 'board' ? 'on' : ''} onClick={() => setTab('board')}><Icon n="board" s={15} />Whiteboard</button>
          </div>
          {tab === 'notes' && <button className="btn ghost ai-btn" onClick={() => setRecap(true)} title="Sends this room's notes and chat to Claude"><Sparkle />Recap</button>}
          </div>
          {recap && <Recap notes={doc!.getText('notes').toString()} chat={doc!.getArray<Msg>('chat').toArray().slice(-80)} spaceId={getState().spaces.find(x => x.roomId === id && !x.archivedAt)?.id ?? null}
            onAppend={t => { const tx = doc!.getText('notes'); tx.insert(tx.length, t) }} onClose={() => setRecap(false)} />}
          {tab === 'notes'
            ? <section className="panel notes-panel"><Notes text={doc!.getText('notes')} onMakeCard={makeCard} /></section>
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
            <h3>Here now <span className="c num">{peers.length}</span></h3>
            <ul className="people">
              {peers.map(p => {
                const lamp = focusing && !p.away
                const talking = voice.speaking.has(p.user.id)
                const coffee = p.coffee && p.coffee > now
                const r = p.react && now - p.react.t < 2600 ? p.react.e : null
                return (
                  <li key={p.user.id} className={(lamp ? 'lamp ' : '') + (p.away ? 'away' : '')}>
                    <span className={'av-wrap' + (talking ? ' talking' : '')}>
                      <Avatar u={p.user} />
                      {r && <span className="float" key={p.react!.t}>{r}</span>}
                      {coffee && <span className="cup" title="On a coffee break">☕</span>}
                    </span>
                    <span className="who">
                      <b>{p.user.name}{p.user.id === me.id ? ' (you)' : ''}</b>
                      <small>{p.away ? 'Away' : p.goal ? p.goal : lamp ? 'Focusing' : 'Here'}</small>
                    </span>
                    {p.voice && <span className={'vchip' + (p.mic ? '' : ' muted')} title={p.mic ? 'In voice, mic on' : 'In voice, muted'}><Icon n="sound" s={14} /></span>}
                  </li>
                )
              })}
            </ul>
            <div className="reacts" role="group" aria-label="Reactions">
              {REACTIONS.map(e => <button key={e} className="icon" aria-label={`React ${e}`} onClick={() => react(e)}>{e}</button>)}
            </div>
          </section>
          <Chat doc={doc!} me={me} conn={conn} />
          <Shelf doc={doc!} me={me} />
          <Music meta={meta!} sound={sound} setSound={s => { setSound(s); amb.play(s) }} />
        </div>
      </div>
    </div>
  )
}

function Goal({ conn }: { conn: RoomConn }) {
  const goal = (conn.awareness.getLocalState()?.goal as string) ?? ''
  const [v, setV] = useState(goal)
  return (
    <form className="goal" onSubmit={e => { e.preventDefault(); conn.awareness.setLocalStateField('goal', v.trim().slice(0, 80)); (document.activeElement as HTMLElement)?.blur(); if (v.trim()) toast('Goal set') }}>
      <input className="input" value={v} onChange={e => setV(e.target.value)} placeholder="This block’s goal" aria-label="Your goal for this focus block" />
    </form>
  )
}

function VoiceBar({ voice, id, me }: { voice: Voice; id: string; me: Me }) {
  if (voice.state === 'off' || voice.state === 'error') return <button className="btn primary" onClick={() => voice.join(id, me)}><Icon n="sound" s={15} />Join voice</button>
  if (voice.state === 'joining') return <button className="btn" disabled>Joining…</button>
  return (
    <div className="vbar">
      <button className={'btn' + (voice.mic ? ' primary' : '')} aria-pressed={voice.mic} onClick={() => voice.setMic(!voice.mic)}>{voice.mic ? 'Mic on' : 'Muted'}</button>
      <button className={'btn' + (voice.sharing ? ' primary' : '')} aria-pressed={voice.sharing} onClick={() => voice.share(!voice.sharing)}><Icon n="board" s={15} />{voice.sharing ? 'Stop sharing' : 'Share screen'}</button>
      <button className="btn ghost" onClick={() => voice.leave()}>Leave voice</button>
    </div>
  )
}

function Screen({ voice, peers }: { voice: Voice; peers: Peer[] }) {
  const ref = useRef<HTMLVideoElement>(null)
  const s = voice.screen!
  useEffect(() => { const el = ref.current; if (!el) return; s.track.attach(el); return () => { s.track.detach(el) } }, [s.track])
  const who = peers.find(p => p.user.id === s.identity)?.user.name ?? 'Someone'
  return (
    <section className="panel screen">
      <h3>{who} is sharing<button className="icon" aria-label="Full screen" onClick={() => ref.current?.requestFullscreen?.().catch(() => {})}><Icon n="board" s={15} /></button></h3>
      <video ref={ref} autoPlay playsInline muted />
    </section>
  )
}

function Chat({ doc, me, conn }: { doc: Y.Doc; me: Me; conn: RoomConn }) {
  const chat = doc.getArray<Msg>('chat')
  const list = chat.toArray().slice(-80)
  const box = useRef<HTMLDivElement>(null)
  const [v, setV] = useState('')
  useEffect(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight }, [list.length])
  const send = () => {
    const t = v.trim()
    if (!t) return
    if (t === '/coffee') { conn.awareness.setLocalStateField('coffee', Date.now() + 15 * 60000); toast('☕ Back in 15'); setV(''); return }
    doc.transact(() => {
      chat.push([{ id: uid(), by: me.id, name: me.name, color: me.color, text: t.slice(0, 1000), at: Date.now() }])
      if (chat.length > 500) chat.delete(0, chat.length - 500)
    })
    if (/\bthank(s| you)\b/i.test(t)) conn.awareness.setLocalStateField('react', { e: '❤️', t: Date.now() })
    setV('')
  }
  return (
    <section className="panel" aria-label="Chat">
      <h3>Chat</h3>
      <div className="chat" ref={box} aria-live="polite">
        {list.map((m, i) => (
          <div key={m.id} className="msg">
            {list[i - 1]?.by !== m.by && <b style={{ color: lab(m.color) }}>{m.name}</b>}
            <span>{m.text}</span>
          </div>
        ))}
        {!list.length && <p className="hint">Say hi</p>}
      </div>
      <form onSubmit={e => { e.preventDefault(); send() }}><input className="input" value={v} onChange={e => setV(e.target.value)} placeholder="Message the room" aria-label="Message" /></form>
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

function Music({ meta, sound, setSound }: { meta: Y.Map<unknown>; sound: amb.Sound; setSound: (s: amb.Sound) => void }) {
  const jam = (meta.get('jam') as string) ?? ''
  const ref = useRef<HTMLInputElement>(null)
  return (
    <section className="panel" aria-label="Music">
      <h3>Music</h3>
      {jam
        ? <div className="row-c"><a className="btn primary" href={jam} target="_blank" rel="noopener noreferrer">Join the room's Spotify Jam</a><button className="btn ghost" onClick={() => meta.delete('jam')}>Remove</button></div>
        : <form onSubmit={e => { e.preventDefault(); const v = ref.current!.value.trim(); if (!/^https:\/\/(open\.spotify\.com|spotify\.link|music\.youtube\.com|(www\.)?youtube\.com|youtu\.be)\//.test(v)) return shake(ref.current); meta.set('jam', v) }}>
            <input ref={ref} className="input" placeholder="Spotify or YouTube link" aria-label="Music link" />
          </form>}
      <p className="hint">Plays from each person’s own account</p>
      <div className="seg" role="radiogroup" aria-label="Ambience" style={{ marginTop: 6 }}>
        {(['off', 'rain', 'brown'] as amb.Sound[]).map(s => <button key={s} role="radio" aria-checked={sound === s} className={sound === s ? 'on' : ''} onClick={() => setSound(s)}>{s === 'off' ? 'Quiet' : s === 'rain' ? 'Rain' : 'Brown noise'}</button>)}
      </div>
      {sound !== 'off' && <input type="range" min="0" max="1" step="0.05" defaultValue="0.5" aria-label="Ambience volume" onChange={e => amb.setLevel(Number(e.target.value))} style={{ width: '100%', marginTop: 10 }} />}
    </section>
  )
}
