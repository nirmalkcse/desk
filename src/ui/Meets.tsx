/* Meetings as questions. Answer before it starts, and what's settled doesn't need the time. If it all is, call it off. */
import { useState } from 'react'
import { addThing, deleteThing, thingsOf, undo, uid, updateThing, useAppState } from '../lib/store'
import { getAuth } from '../lib/auth'
import { everyone, meetOf, questions, standing, type Question } from '../lib/meet'
import { membersOf, roleOf, useSync } from '../lib/sync'
import type { ID, Thing } from '../lib/types'
import { feel } from '../lib/feel'
import { HoldButton, Icon } from './bits'
import { Avatar } from './account'
import { go } from './route'
import { toast } from './ui'

const pad = (n: number) => String(n).padStart(2, '0'), local = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}` }
export const whenSays = (t: number) => new Date(t).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

function Asked({ t, q, can }: { t: Thing; q: Question; can: boolean }) {
  const me = getAuth()?.user.id ?? '', people = membersOf(t.spaceId!), mine = q.answers.find(a => a.by === me), [v, setV] = useState(mine?.text ?? ''), [pick, setPick] = useState(false), [end, setEnd] = useState<string | null>(null), at = `${q.id}:${me}`, d = meetOf(t)
  const name = (id: ID) => people.find(p => p.id === id)?.name ?? 'Someone', said = (talk: boolean) => { if (!talk && !v.trim()) return; updateThing(t.id, { data: { said: { ...d.said, [at]: { text: v.trim().slice(0, 1000), at: Date.now(), ...(talk ? { talk: true } : {}) } } } }); feel('tap') }
  const set = (p: Partial<typeof q>) => updateThing(t.id, { data: { qs: { ...d.qs, [q.id]: { text: q.text, who: q.who, order: q.order, ...p } } } })
  const settle = (text: string | null) => { const s = { ...d.settled }; if (text === null) delete s[q.id]; else s[q.id] = text.trim().slice(0, 500) || 'Settled'; updateThing(t.id, { data: { settled: s } }); setEnd(null); feel(text === null ? 'tap' : 'success') }
  return (
    <li className={'mq' + (q.settled ? ' settled' : '')}>
      <div className="mq-h">{can && !q.settled ? <input className="mq-t" value={q.text} placeholder="What needs deciding?" aria-label="Question" onChange={e => set({ text: e.target.value.slice(0, 300) })} /> : <b className="mq-t">{q.text}</b>}
        <button className="mq-who" aria-expanded={pick} aria-label="Who should answer" disabled={!can || !!q.settled} onClick={() => setPick(!pick)}>{q.who.slice(0, 5).map(w => { const p = people.find(x => x.id === w); return p && <span key={w} className={q.waiting.includes(w) ? 'wait' : ''}><Avatar u={p} size={24} /></span> })}{!q.who.length && <span className="sub">Ask someone</span>}</button></div>
      {pick && <div className="pick list mq-pick">{people.slice(0, 40).map(p => <button key={p.id} className={q.who.includes(p.id) ? 'on' : ''} aria-pressed={q.who.includes(p.id)} onClick={() => { set({ who: q.who.includes(p.id) ? q.who.filter(x => x !== p.id) : [...q.who, p.id] }); feel('tap') }}>{p.name}</button>)}{can && <button onClick={() => { const n = { ...d.qs }; delete n[q.id]; updateThing(t.id, { data: { qs: n } }); toast('Question removed', undo) }}><Icon n="trash" s={14} />Remove this question</button>}</div>}
      {q.settled ? <p className="mq-s"><Icon n="checks" s={14} />{q.settled}{can && <button className="un-link quiet" onClick={() => settle(null)}>Reopen</button>}</p> : <>
        {q.answers.filter(a => a.by !== me || !q.who.includes(me)).map(a => <p key={a.by} className="mq-a"><span>{name(a.by)}</span>{a.text || 'Let’s talk about it.'}{a.text && a.talk && <em> Let’s talk about it.</em>}</p>)}
        {q.who.includes(me) && <form className="mq-me" onSubmit={e => { e.preventDefault(); said(false) }}><input value={v} placeholder="Your answer" aria-label={`Your answer to: ${q.text}`} maxLength={1000} onChange={e => setV(e.target.value)} />{v.trim() && v.trim() !== mine?.text && <button className="un-link">Answer</button>}<button type="button" className={'un-link quiet' + (mine?.talk ? ' on' : '')} aria-pressed={!!mine?.talk} onClick={() => said(!mine?.talk)}>Let’s talk</button></form>}
        {can && q.answers.length > 0 && (end === null ? <button className={'un-link' + (q.agreed ? '' : ' quiet')} onClick={() => setEnd(q.answers.at(-1)?.text ?? '')}><Icon n="checks" s={14} />Settle it</button> : <form className="mq-me" onSubmit={e => { e.preventDefault(); settle(end) }}><input autoFocus value={end} aria-label="How it was settled" onChange={e => setEnd(e.target.value)} /><button className="un-link"><Icon n="checks" s={14} />Settled</button></form>)}
      </>}
    </li>
  )
}
function Meeting({ t }: { t: Thing }) {
  useSync(); const s = useAppState(), d = meetOf(t), st = standing(d), qs = questions(d), me = getAuth()?.user.id, [open, setOpen] = useState(() => !d.off && (!st.all || qs.some(q => me && q.waiting.includes(me)))), can = roleOf(t.spaceId!) !== 'viewer', room = s.spaces.find(x => x.id === t.spaceId)?.roomId, near = d.at && Math.abs(d.at - Date.now()) < 3600_000
  const n = everyone(t).length, says = d.off ? 'Called off' : !st.all ? 'Add what needs deciding' : st.done ? 'Nothing left to talk about' : st.left < st.all ? `${st.left} of ${st.all} left. ${st.minutes} minutes should do` : st.ready ? `${st.ready} ready to settle` : `${st.all} ${st.all === 1 ? 'question' : 'questions'}`
  return (
    <article className={'goal meet' + (st.done && !d.off ? ' free' : '') + (d.off ? ' off' : '')}>
      <button className="goal-h" aria-expanded={open} onClick={() => setOpen(!open)}><Icon n="cal" s={20} /><span className="who"><b>{t.name || 'A meeting'}</b><small>{d.at ? whenSays(d.at) : 'No time yet'}{!d.off && ` · ${d.minutes} minutes`}</small></span><span className="health">{says}</span></button>
      {open && <div className="goal-b">
        {can && !d.off && <div className="row-c start mt-set"><input className="input" value={t.name} placeholder="What’s it called?" aria-label="Meeting" onChange={e => updateThing(t.id, { name: e.target.value.slice(0, 120) })} /><input className="input" type="datetime-local" aria-label="When" value={d.at ? local(d.at) : ''} onChange={e => updateThing(t.id, { data: { at: e.target.value ? new Date(e.target.value).getTime() : null } })} /><select className="input" aria-label="How long" value={d.minutes} onChange={e => updateThing(t.id, { data: { minutes: Number(e.target.value) } })}>{[15, 30, 45, 60, 90].map(m => <option key={m} value={m}>{m} minutes</option>)}</select></div>}
        <ol className="mqs">{qs.map(q => <Asked key={q.id} t={t} q={q} can={can && !d.off} />)}</ol>
        {can && !d.off && <button className="btn" onClick={() => { updateThing(t.id, { data: { qs: { ...d.qs, [uid().slice(0, 8)]: { text: '', who: [], order: Date.now() } } } }); feel('tap') }}><Icon n="plus" s={14} />Question</button>}
        {st.done && !d.off && can && <div className="mt-free"><p><b>Everything’s settled.</b> {n > 1 ? `That’s ${d.minutes} minutes back for ${n} people.` : `That’s ${d.minutes} minutes back.`}</p><button className="btn primary" onClick={() => { updateThing(t.id, { data: { off: Date.now() } }); feel('success'); toast('Called off. Everyone’s been told', undo) }}>Call it off</button></div>}
        <div className="row-c start">{near && room && !d.off && <button className="btn" onClick={() => go(`room-${room}`)}>Open the room</button>}{d.off ? can && <button className="un-link quiet" onClick={() => updateThing(t.id, { data: { off: null } })}>Have it after all</button> : null}<span className="grow" />{can && <span className="soft"><HoldButton onDone={() => { deleteThing(t.id); toast('Meeting removed', undo) }}><Icon n="trash" s={15} /></HoldButton></span>}</div>
      </div>}
    </article>
  )
}
export function Meets({ spaceId }: { spaceId: ID }) {
  const s = useAppState(), sp = s.spaces.find(x => x.id === spaceId), [old, setOld] = useState(false); if (!sp?.shared) return null
  const all = thingsOf(s, spaceId, 'meet').sort((a, b) => (meetOf(a).at ?? Infinity) - (meetOf(b).at ?? Infinity)), past = (t: Thing) => { const d = meetOf(t); return (!!d.off && Date.now() - d.off > 86400_000) || (!!d.at && d.at + d.minutes * 60_000 < Date.now() - 3600_000) }, list = all.filter(t => old || !past(t)), n = all.filter(past).length
  const fresh = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(10, 0, 0, 0); addThing('meet', spaceId, '', { at: d.getTime(), minutes: 30, qs: {}, said: {}, settled: {} }, getAuth()?.user.id); feel('tap') }
  return <section className="sec"><h2>Meetings{list.length > 0 && <span className="c num">{list.length}</span>}<button className="sec-act" onClick={fresh}>New meeting</button></h2>{list.map(t => <Meeting key={t.id} t={t} />)}{!list.length && <p className="sub">Invite people to questions. They answer beforehand, and if nothing’s left to talk about, you can call it off.</p>}{n > 0 && !old && <button className="un-link quiet" onClick={() => setOld(true)}>{n} earlier</button>}</section>
}
