/*
 * Knocks (docs/design-plan.md): someone at your door. A call into a room is one small paper slip in the stack
 * above the dock: their face, one line, Join and Not now. Its edge drains like a fuse while it rings, for 30 s.
 * "Not now" offers a word to send back. A missed call stays in For you. No bell, no red badge.
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { api } from '../lib/auth'
import { rememberRoom } from '../lib/store'
import { feel } from '../lib/feel'
import { ring, tap } from '../lib/knock-sound'
import { canPush, osNotify, pushing, setPushing } from '../lib/push'
import { seen } from '../lib/post'
import { Avatar } from './account'
import { Icon } from './bits'
import { go } from './route'
import { toast } from './ui'

interface Call { id: string; by: string; byId: string | null; color: number; photo: string | null; room: string; name: string; at: number; stop: () => void }
let calls: Call[] = []; const subs = new Set<() => void>()
const set = (c: Call[]) => { calls = c; subs.forEach(f => f()) }
const drop = (id: string) => { calls.find(c => c.id === id)?.stop(); set(calls.filter(c => c.id !== id)) }
const RING = 30_000

/** A live notice arrived. Calls ring; what's addressed to you gets one soft tap; a hidden Desk shows a system notification. */
export function heard(m: { id?: string; kind: string; by: string | null; byId?: string | null; color?: number | null; photo?: string | null; text: string; ref?: string | null; ring?: boolean; hush?: boolean }) {
  if (m.hush) return // from a space you've muted: it's in For you, quietly
  if (m.ring && m.ref && m.id) {
    if (calls.some(c => c.id === m.id)) return
    const call: Call = { id: m.id, by: m.by ?? 'Someone', byId: m.byId ?? null, color: m.color ?? 5, photo: m.photo ?? null, room: m.ref, name: m.text || 'a room', at: Date.now(), stop: ring() }
    set([call, ...calls]); feel('heavy')
    osNotify({ title: `${call.by} is calling you`, body: `Into ${call.name}`, tag: `invite-${call.room}`, url: `#room-${call.room}`, ring: true, id: call.id })
    setTimeout(() => { if (calls.some(c => c.id === call.id)) drop(call.id) }, RING) // missed: it waits in For you
    return
  }
  if (['mention', 'asked', 'handed', 'assigned', 'slip', 'knock'].includes(m.kind)) { tap(); osNotify({ title: `${m.by ?? 'Someone'}`, body: m.text, tag: m.id ?? m.kind, url: '#inbox' }) }
}

export function KnockSlips() {
  const list = useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => calls)
  if (!list.length) return null
  return <div className="knocks">{list.map(c => <Slip key={c.id} c={c} />)}</div>
}

function Slip({ c }: { c: Call }) {
  const [later, setLater] = useState(false), [offer, setOffer] = useState(false)
  useEffect(() => { if (canPush() && Notification.permission === 'default') void pushing().then(on => setOffer(!on)) }, [])
  const join = () => { drop(c.id); seen([c.id]); rememberRoom(c.room, c.name); feel('success'); go(`room-${c.room}`) }
  const answer = (text: string) => { drop(c.id); void api(`invites/${c.id}/answer`, 'POST', { text }).then(() => toast(`${c.by} knows: ${text}`), () => toast('Couldn’t send that')) }
  return (
    <div className="knock-slip" role="alertdialog" aria-label={`${c.by} is calling you into ${c.name}`}>
      <i className="knock-fuse" style={{ animationDuration: `${RING}ms` }} aria-hidden="true" />
      <Avatar u={{ name: c.by, color: c.color, id: c.byId ?? undefined, photo: c.photo }} size={40} />
      <p><b>{c.by}</b> is calling you into <b>{c.name}</b></p>
      {!later ? <div className="knock-acts">
        <button className="btn sm ghost" onClick={() => { setLater(true); c.stop() }}>Not now</button>
        <button className="btn sm primary" autoFocus onClick={join}><Icon n="sound" s={14} />Join</button>
      </div> : <div className="knock-acts words">
        {['In 5 minutes', 'Can’t today', 'Not now'].map(w => <button key={w} className="btn sm" onClick={() => answer(w)}>{w}</button>)}
      </div>}
      {offer && <p className="knock-offer">Ring even when Desk isn’t open? <button className="linkish" onClick={() => void setPushing(true).then(on => { setOffer(false); toast(on ? 'Done. Desk will reach you when it’s closed' : 'Your browser said no; you can change it in its settings') })}>Turn on</button></p>}
    </div>
  )
}

/** In a room: call someone in. The people you share a space or an organisation with. */
export function InviteButton({ room, name }: { room: string; name: string }) {
  const [open, setOpen] = useState(false), [people, setPeople] = useState<{ id: string; name: string; color: number; photo: string | null }[] | null>(null), [q, setQ] = useState('')
  useEffect(() => { if (open && !people) void api<typeof people>('me/people').then(setPeople, () => setPeople([])) }, [open, people])
  const call = (p: { id: string; name: string }) => void api<{ rings: boolean }>('invites', 'POST', { to: p.id, room, name }).then(r => { feel('tap'); toast(r.rings ? `Calling ${p.name}…` : `${p.name} will see it at their next break`); setOpen(false) }, () => toast('Couldn’t call them'))
  const shown = (people ?? []).filter(p => p.name.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <span className="vmenu invite-menu">
      <button className="btn sm" aria-expanded={open} onClick={() => setOpen(!open)}><Icon n="plus" s={14} />Invite</button>
      {open && <div className="pop invite-pop" role="dialog" aria-label="Call someone in">
        <input className="input" autoFocus placeholder="Who?" aria-label="Find someone to call in" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') setOpen(false) }} />
        {!people ? <p className="sub">Finding people…</p> : !shown.length ? <p className="sub">{people.length ? 'Nobody by that name.' : 'Share a space with someone, and you can call them in here.'}</p>
          : <div className="pick list">{shown.slice(0, 12).map(p => <button key={p.id} onClick={() => call(p)}><Avatar u={p} size={24} />{p.name}</button>)}</div>}
      </div>}
    </span>
  )
}
