/*
 * Hand it over. Passing work on isn't done when it's sent, it's done when it's understood. So the
 * person receiving says back in one line what they'll do, and only when you say "yes, that's it" does
 * it become theirs. Until then it's still yours. For small things, plain assigning is right there too.
 */
import { useMemo, useRef, useState } from 'react'
import type { Card, Handoff } from '../lib/types'
import { logCard, updateCard, undo, useAppState } from '../lib/store'
import { getAuth, useAuth } from '../lib/auth'
import { membersOf, useSync } from '../lib/sync'
import { feel } from '../lib/feel'
import { Avatar } from './account'
import { Icon, shake } from './bits'
import { Trade, useRoom } from './Post'
import { setUI, toast } from './ui'

const nameIn = (space: string | null, id: string) => (space ? membersOf(space).find(m => m.id === id)?.name : undefined) ?? 'Someone'
const first = (n: string) => n.split(' ')[0]

export function offer(c: Card, to: string, note: string) {
  const me = getAuth()?.user.id; if (!me) return
  updateCard(c.id, { handoff: { from: me, to, at: Date.now(), note: note.trim() } }); logCard('handoff', c.id, `Offered to ${nameIn(c.spaceId, to)}`)
  feel('stick'); toast(`${first(nameIn(c.spaceId, to))} will say it back`, undo)
}
const set = (c: Card, h: Partial<Handoff>) => updateCard(c.id, { handoff: { ...c.handoff!, ...h } })
const accept = (c: Card) => { const to = c.handoff!.to; updateCard(c.id, { assignee: to, askedBy: c.handoff!.from, handoff: null }); logCard('handoff', c.id, `Handed to ${nameIn(c.spaceId, to)}`); feel('success'); toast(`It’s ${first(nameIn(c.spaceId, to))}’s now`, undo) }
const drop = (c: Card, text: string) => { updateCard(c.id, { handoff: null }); logCard('handoff', c.id, text); feel('tap') }

/** Pick who, and say what matters. */
export function GivePick({ c, to, done }: { c: Card; to: { id: string; name: string; color: number }; done: () => void }) {
  const ref = useRef<HTMLInputElement>(null), room = useRoom(c.spaceId, to.id), [asked, setAsked] = useState(false)
  if (room?.full && !asked) return <div className="pick give"><span className="give-to"><Avatar u={to} size={24} /><b>{to.name}</b></span><Trade name={to.name} room={room} go={() => setAsked(true)} /></div>
  return (
    <form className="pick give" onSubmit={e => { e.preventDefault(); offer(c, to.id, ref.current!.value); done() }}>
      <span className="give-to"><Avatar u={to} size={24} /><b>{to.name}</b></span>
      <input ref={ref} className="input" autoFocus maxLength={300} placeholder="What matters most? (optional)" aria-label="What matters most" />
      <button className="btn primary wide">Hand it over</button>
      <p className="ai-note">{first(to.name)} says back what they’ll do. It’s yours until you agree.</p>
      <button type="button" className="linkish quiet centre" onClick={() => { updateCard(c.id, { assignee: to.id, askedBy: getAuth()?.user.id }); done() }}>Just assign it</button>
    </form>
  )
}

/** Where a handover stands, for whoever is looking. */
export function HandSlip({ c, card }: { c: Card; /** Shown away from the card, so say which it is. */ card?: boolean }) {
  useSync(); const me = useAuth()?.user.id, h = c.handoff, [v, setV] = useState(''), [no, setNo] = useState(false), box = useRef<HTMLInputElement>(null)
  if (!h || !me) return null
  const from = nameIn(c.spaceId, h.from), to = nameIn(c.spaceId, h.to), title = card && <button type="button" className="hs-t" onClick={() => setUI({ card: c.id })}>{c.title || 'Untitled'}</button>
  if (h.to === me && !h.said) return (
    <form className="handslip" onSubmit={e => { e.preventDefault(); if (!v.trim()) return shake(box.current); set(c, { said: v.trim(), back: '' }); setV(''); feel('pen') }}>
      <p>{title}<b>{first(from)}</b> {h.back ? <>says: not quite. <q>{h.back}</q></> : <>is handing you this{h.note ? <>: <q>{h.note}</q></> : '.'}</>}</p>
      <label><span>I’ll</span><input ref={box} value={v} maxLength={300} placeholder="say back what you’ll do" aria-label="Say back what you’ll do" onChange={e => setV(e.target.value)} /></label>
      <span className="hs-a"><button className="un-link"><Icon n="checks" s={14} />Say it back</button><button type="button" className="un-link quiet" onClick={() => drop(c, 'Handed back')}>I can’t take this</button></span>
    </form>)
  if (h.to === me) return <div className="handslip"><p>{title}You said: <q>I’ll {h.said}</q> Waiting for {first(from)} to agree.</p></div>
  if (h.from === me && h.said) return (
    <form className="handslip" onSubmit={e => { e.preventDefault(); if (!no) return accept(c); if (!v.trim()) return shake(box.current); set(c, { said: '', back: v.trim() }); setV(''); setNo(false) }}>
      <p>{title}<b>{first(to)}</b>: <q>I’ll {h.said}</q></p>
      {no && <label><span>Not quite:</span><input ref={box} autoFocus value={v} maxLength={300} aria-label="What’s different" onChange={e => setV(e.target.value)} /></label>}
      <span className="hs-a">{no ? <><button className="un-link">Send</button><button type="button" className="un-link quiet" onClick={() => setNo(false)}>Back</button></> : <><button className="un-link"><Icon n="checks" s={14} />Yes, that’s it</button><button type="button" className="un-link quiet" onClick={() => setNo(true)}>Not quite…</button></>}</span>
    </form>)
  return <div className="handslip"><p>{title}{h.from === me ? 'You’re' : `${first(from)} is`} handing this to {first(to)}.{h.from === me && <> <button type="button" className="linkish" onClick={() => drop(c, 'Kept it')}>Keep it instead</button></>}</p></div>
}

/** On your desk: what's being handed to you, and what's waiting for your yes. */
export function Handed() {
  const s = useAppState(), me = useAuth()?.user.id
  const list = useMemo(() => (me ? s.cards.filter(c => c.handoff && !c.doneAt && !c.archivedAt && ((c.handoff.to === me && !c.handoff.said) || (c.handoff.from === me && !!c.handoff.said))).sort((a, b) => b.handoff!.at - a.handoff!.at) : []), [s.cards, me])
  if (!list.length) return null
  return <section className="sec handed"><h2>Handed over<span className="c num">{list.length}</span></h2>{list.map(c => <HandSlip key={c.id} c={c} card />)}</section>
}
