/*
 * For you: the few things someone meant you to see. On your desk while they're new, all of them in the
 * inbox. And leaving a note for someone: it slips under their door and waits for their next break.
 */
import { useEffect, useRef, useState } from 'react'
import { api, ApiError, useAuth } from '../lib/auth'
import { forget, refreshPost, SAYS, seen, usePost, type Notice } from '../lib/post'
import { cardById, getState, setPref, updateCard, undo, useAppState } from '../lib/store'
import { formatDue } from '../lib/dates'
import type { Card, ID } from '../lib/types'
import { feel } from '../lib/feel'
import { Avatar } from './account'
import { ago, Icon, shake } from './bits'
import { go } from './route'
import { why } from './signin'
import { setUI, toast } from './ui'
import { Empty } from './States'

function Line({ n }: { n: Notice }) {
  const s = useAppState(), c = cardById(s, n.card), sp = s.spaces.find(x => x.id === n.space), talk = n.kind === 'slip' || n.kind === 'knock', [back, setBack] = useState(false)
  const open = () => { seen([n.id]); if (c) setUI({ card: c.id }); else if (n.space && sp) { if (['meet', 'ready', 'off'].includes(n.kind)) setPref('views', { ...getState().prefs.views, [n.space]: 'overview' }); go(`s-${n.space}`) } }
  return (
    <li className={'pl' + (n.seen ? '' : ' new') + (n.kind === 'knock' ? ' knock' : '')}>
      {n.by ? <Avatar u={n.by} size={30} /> : <span className="av" style={{ width: 30, height: 30 }} />}
      <div className="pl-b">
        <button className="pl-m" onClick={open} disabled={!c && !sp}><span>{(SAYS[n.kind] ?? (() => 'Something happened'))(n.by?.name ?? 'Someone')}</span><b className={talk ? 'hand' : ''}>{n.text}</b></button>
        <small>{ago(n.at)}{sp && ` · ${sp.name}`}</small>
        {back && n.by && <Slip to={n.by} space={n.space} card={n.card} done={() => { setBack(false); seen([n.id]) }} />}
      </div>
      {talk && n.by && !back && <button className="un-link" onClick={() => setBack(true)}>Answer</button>}
      <button className="icon" aria-label="Put away" title="Put away" onClick={() => { forget(n.id); feel('tap') }}><Icon n="x" s={14} /></button>
    </li>
  )
}
/** On the desk: only what's new. Nothing new, nothing here. */
export function ForYou() {
  const { list } = usePost(), fresh = list.filter(n => !n.seen)
  if (!fresh.length) return null
  return <section className="sec foryou"><h2>For you<span className="c num">{fresh.length}</span><button className="sec-act" onClick={() => seen()}>Seen</button>{list.length > fresh.length && <button className="sec-act" onClick={() => go('inbox')}>Everything</button>}</h2><ul className="plist">{fresh.slice(0, 5).map(n => <Line key={n.id} n={n} />)}</ul>{fresh.length > 5 && <button className="wall-more" onClick={() => go('inbox')}>{fresh.length - 5} more</button>}</section>
}
export function InboxPage() {
  const { list, waiting } = usePost(), auth = useAuth()
  useEffect(() => { void refreshPost() }, [])
  return <div className="page"><h1 className="hello">For you</h1>{!auth ? <Empty draw={{ page: 'inbox' }} says="Notes from people you share spaces with arrive here once you’re signed in." action={{ label: 'Sign in', run: () => setUI({ account: true }) }} /> : <>
    {waiting > 0 && <p className="sub">{waiting} {waiting === 1 ? 'thing is' : 'things are'} waiting for your break.</p>}
    <ul className="plist">{list.map(n => <Line key={n.id} n={n} />)}</ul>{!list.length && <Empty draw={{ page: 'inbox' }} says="No notes under the door. When someone leaves you one, it waits here." />}</>}</div>
}
/** Leave a note for someone. */
export function Slip({ to, space, card, done }: { to: { id: string; name: string }; space?: ID | null; card?: ID | null; done: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null), [urgent, setUrgent] = useState(false), first = to.name.split(' ')[0]
  useEffect(() => { ref.current?.focus() }, [])
  const send = () => { const text = ref.current!.value.trim(); if (!text) return shake(ref.current); void api('slips', 'POST', { to: to.id, text, urgent, space, card }).then(() => { feel(urgent ? 'tap' : 'stick'); toast(urgent ? `You knocked on ${first}’s door` : `Under the door. ${first} gets it at the next break`); done() }, e => toast(e instanceof ApiError && e.code === 'slow-down' && urgent ? 'You’ve knocked enough for now. It’ll wait for a break instead.' : e instanceof ApiError && e.code === 'cannot-see-it' ? `${first} can’t open that card` : why(e))) }
  return <form className="slip" onSubmit={e => { e.preventDefault(); send() }}><textarea ref={ref} rows={2} maxLength={600} placeholder={`A note for ${first}`} aria-label={`A note for ${to.name}`} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } if (e.key === 'Escape') { e.stopPropagation(); done() } }} /><div className="row-c start"><label className="slip-u"><input type="checkbox" checked={urgent} onChange={e => setUrgent(e.target.checked)} />It can’t wait</label><span className="grow" /><button type="button" className="un-link quiet" onClick={done}>Cancel</button><button className="un-link">{urgent ? 'Knock' : 'Slip it under'}</button></div></form>
}
/** A face you can leave a note for. */
export function Face({ u, size = 26, ring, space, card }: { u: { id: string; name: string; color: number }; size?: number; ring?: boolean; space?: ID | null; card?: ID | null }) {
  const [open, setOpen] = useState(false), ref = useRef<HTMLSpanElement>(null), me = useAuth()?.user.id
  useEffect(() => { if (!open) return; const off = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }; addEventListener('pointerdown', off, true); return () => removeEventListener('pointerdown', off, true) }, [open])
  if (!me || u.id === me) return <Avatar u={u} size={size} ring={ring} />
  return <span className="face" ref={ref}><button aria-label={`${u.name}. Leave a note`} aria-expanded={open} onClick={e => { e.stopPropagation(); setOpen(!open) }}><Avatar u={u} size={size} ring={ring} /></button>{open && <div className="pop facepop"><b>{u.name}</b><Slip to={u} space={space} card={card} done={() => setOpen(false)} /></div>}</span>
}

// ---------- trade, don't pile ----------

type Room = { full: boolean; yours?: { space: ID; id: ID; title: string; due: string | null }[] }
/** Is there room on their desk? Only ever answers for someone you share a space with. */
export function useRoom(space: ID | null, user: ID | null) { const [r, setR] = useState<Room | null>(null); useEffect(() => { setR(null); if (space && user) void api<Room>(`spaces/${space}/room/${user}`).then(setR, () => setR({ full: false })) }, [space, user]); return r }
/** Their desk is full. Pick which of your own requests should wait, or ask anyway. */
export function Trade({ name, room, go: give }: { name: string; room: Room; go: () => void }) {
  const s = useAppState(), first = name.split(' ')[0], mine = (room.yours ?? []).map(y => ({ y, c: cardById(s, y.id) })).filter((x): x is { y: NonNullable<Room['yours']>[number]; c: Card } => !!x.c)
  return <div className="trade"><p><b>{first}’s desk is full.</b> {mine.length ? 'Which of yours should wait?' : 'You haven’t asked for anything that’s on it.'}</p>{mine.map(({ c }) => <button key={c.id} className="trade-c" onClick={() => { updateCard(c.id, { assignee: null, askedBy: null }); toast(`“${c.title}” is off ${first}’s desk`, undo); give() }}><Icon n="undo" s={14} />{c.title}<small>{c.due ? formatDue(c.due) : ''}</small></button>)}<button className="linkish quiet centre" onClick={give}>Ask anyway</button></div>
}
export function RoomSetting() {
  const [v, setV] = useState<{ limit: number | null; now: number } | null>(null)
  useEffect(() => { void api<{ limit: number | null; now: number }>('me/room').then(setV, () => {}) }, [])
  return <label className="set"><div><b>How much your desk holds</b><small>{v?.limit ? `${v.now} of ${v.limit} now. When it’s full, people choose which of their own requests should wait.` : 'Set a number, and people can’t quietly pile more on.'}</small></div><select aria-label="How much your desk holds" value={v?.limit ?? 0} onChange={e => { const limit = Number(e.target.value) || null; setV(x => ({ now: x?.now ?? 0, limit })); void api('me/room', 'PATCH', { limit }) }}>{[0, 3, 5, 8, 12, 20].map(n => <option key={n} value={n}>{n || 'No limit'}</option>)}</select></label>
}
