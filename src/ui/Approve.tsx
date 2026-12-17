/* "Needs a yes from…": someone has to agree before this counts as done. They say yes, or say what's missing. */
import { useState } from 'react'
import { logCard, updateCard, undo, useAppState } from '../lib/store'
import { getAuth } from '../lib/auth'
import { membersOf, useSync } from '../lib/sync'
import type { Approval, Card } from '../lib/types'
import { feel } from '../lib/feel'
import { Icon } from './bits'
import { toast } from './ui'

const nameIn = (c: Card, id: string) => membersOf(c.spaceId ?? '').find(m => m.id === id)?.name ?? 'Someone'
export const awaiting = (c: Card) => !!c.approval && c.approval.ask.some(a => !c.approval!.ok.includes(a))
const set = (c: Card, a: Approval | null) => updateCard(c.id, { approval: a })
export function ApprovePick({ c }: { c: Card }) {
  const a = c.approval ?? { by: getAuth()?.user.id ?? '', ask: [], ok: [] }, flip = (id: string) => { const ask = a.ask.includes(id) ? a.ask.filter(x => x !== id) : [...a.ask, id]; set(c, ask.length ? { ...a, ask, ok: a.ok.filter(x => ask.includes(x)), no: null } : null); feel('tap') }
  return <div className="pick list">{membersOf(c.spaceId ?? '').slice(0, 30).map(m => <button key={m.id} className={a.ask.includes(m.id) ? 'on' : ''} aria-pressed={a.ask.includes(m.id)} onClick={() => flip(m.id)}>{m.name}{a.ok.includes(m.id) && <><span className="grow" /><Icon n="checks" s={14} /></>}</button>)}</div>
}
export function ApproveSlip({ c }: { c: Card }) {
  useSync(); useAppState(); const me = getAuth()?.user.id, a = c.approval, [no, setNo] = useState(false), [v, setV] = useState('')
  if (!a || !me) return null
  const left = a.ask.filter(x => !a.ok.includes(x)), mine = left.includes(me)
  if (!left.length) return <div className="handslip ok"><p><Icon n="checks" s={14} /> {a.ok.map(x => nameIn(c, x)).join(' and ')} said yes.</p></div>
  return <form className="handslip" onSubmit={e => { e.preventDefault(); if (!no) { set(c, { ...a, ok: [...a.ok, me], no: null }); logCard('handoff', c.id, `${nameIn(c, me)} said yes`); feel('success'); toast('You said yes', undo) } else if (v.trim()) { set(c, { ...a, no: { by: me, why: v.trim().slice(0, 300) } }); logCard('handoff', c.id, `${nameIn(c, me)}: not yet`); setNo(false); setV('') } }}>
    <p>{a.no ? <><b>{nameIn(c, a.no.by)}</b> says not yet: <q>{a.no.why}</q></> : mine ? <><b>{nameIn(c, a.by)}</b> needs your yes on this.</> : <>Waiting for a yes from {left.map(x => nameIn(c, x)).join(' and ')}.</>}</p>
    {no && <label><span>Not yet:</span><input autoFocus value={v} maxLength={300} aria-label="What’s missing" onChange={e => setV(e.target.value)} /></label>}
    {mine && <span className="hs-a"><button className="un-link"><Icon n="checks" s={14} />{no ? 'Send' : 'Yes'}</button><button type="button" className="un-link quiet" onClick={() => setNo(!no)}>{no ? 'Back' : 'Not yet…'}</button></span>}
  </form>
}
