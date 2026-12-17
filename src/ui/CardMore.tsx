/* A card's finer details: when it starts, what it waits for, the goal it serves, and how it comes back. */
import { useState } from 'react'
import { CHOICES, saysRepeat } from '../lib/repeat'
import { cardById, cardsOf, thingsOf, updateCard, useAppState } from '../lib/store'
import type { Card, ID } from '../lib/types'
import { Icon } from './bits'
import { go } from './route'
import { setUI } from './ui'

/** Would waiting for `on` end up waiting for itself? */
export function circular(get: (id: ID) => Card | undefined, card: ID, on: ID): boolean { const seen = new Set<ID>(), look = (id: ID): boolean => { if (id === card) return true; if (seen.has(id)) return false; seen.add(id); return !!get(id)?.blockedBy?.some(look) }; return look(on) }

export function WaitPick({ c }: { c: Card }) {
  const s = useAppState(), [q, setQ] = useState(''), now = c.blockedBy ?? []
  const found = q.trim() ? cardsOf(s, c.spaceId).filter(x => x.id !== c.id && !x.doneAt && !now.includes(x.id) && x.title.toLowerCase().includes(q.toLowerCase())).slice(0, 7) : []
  return <div className="pick list waitpick">
    <input className="input" autoFocus placeholder="What has to finish first?" aria-label="What has to finish first" value={q} onChange={e => setQ(e.target.value)} />
    {found.map(x => { const no = circular(id => cardById(s, id), c.id, x.id); return <button key={x.id} disabled={no} title={no ? 'That one is already waiting for this' : undefined} onClick={() => { updateCard(c.id, { blockedBy: [...now, x.id] }); setQ('') }}>{x.title || 'Untitled'}</button> })}
    {now.map(id => { const x = cardById(s, id); return x && <button key={id} className="on" onClick={() => updateCard(c.id, { blockedBy: now.filter(i => i !== id) })}><Icon n={x.doneAt ? 'checks' : 'clock'} s={14} />{x.title}<span className="grow" />×</button> })}
  </div>
}
/** The ones it's waiting for, and the ones waiting for it. */
export function Waits({ c }: { c: Card }) {
  const s = useAppState(), first = (c.blockedBy ?? []).map(id => cardById(s, id)).filter((x): x is Card => !!x && !x.archivedAt), after = c.spaceId ? cardsOf(s, c.spaceId).filter(x => x.blockedBy?.includes(c.id) && !x.doneAt) : []
  if (!first.length && !after.length) return null
  const Link = (x: Card) => <button key={x.id} className={'wlink' + (x.doneAt ? ' done' : '')} onClick={() => setUI({ card: x.id })}>{x.title || 'Untitled'}</button>
  return <div className="waitlist">{first.length > 0 && <p><span>After</span>{first.map(Link)}</p>}{after.length > 0 && <p><span>Then</span>{after.slice(0, 8).map(Link)}</p>}</div>
}
export function GoalPick({ c, done }: { c: Card; done: () => void }) {
  const goals = thingsOf(useAppState(), c.spaceId, 'goal')
  return <div className="pick list">{goals.map(g => <button key={g.id} className={c.goalId === g.id ? 'on' : ''} onClick={() => { updateCard(c.id, { goalId: c.goalId === g.id ? null : g.id }); done() }}>{g.name}</button>)}{!goals.length && <span className="sub" style={{ padding: 8, margin: 0 }}>No goals yet. Add one in the Overview.</span>}</div>
}
export function RepeatPick({ c, done }: { c: Card; done: () => void }) {
  return <div className="pick list">{CHOICES.map(([k, l]) => <button key={k} className={c.repeat === k ? 'on' : ''} onClick={() => { updateCard(c.id, { repeat: k }); done() }}>{l}</button>)}{c.repeat && <button onClick={() => { updateCard(c.id, { repeat: null }); done() }}>Stop repeating</button>}<span className="sub" style={{ padding: '6px 10px', margin: 0 }}>The next one appears when you finish this one.</span></div>
}
/** The documents that mention this card. */
const STATE: Record<string, string> = { open: 'open', draft: 'draft', merged: 'merged', closed: 'closed' }
/** Branches, pull requests and commits that mention this card. */
export function Code({ c }: { c: Card }) {
  const [all, setAll] = useState(false), l = [...(c.links ?? [])].reverse(), big = l.filter(x => x.kind !== 'commit'), com = l.filter(x => x.kind === 'commit'); if (!l.length) return null
  return <ul className="codes">{[...big, ...(all || !big.length ? com.slice(0, 20) : [])].map(x => <li key={x.id}><a href={x.url} target="_blank" rel="noreferrer noopener"><i className={'code-i ' + (x.state || x.kind)} aria-hidden="true" /><span>{x.title}</span><small>{[x.kind === 'pr' ? STATE[x.state] ?? '' : x.kind, x.by].filter(Boolean).join(' · ')}</small></a></li>)}{!all && big.length > 0 && com.length > 0 && <li><button className="un-link quiet" onClick={() => setAll(true)}>{com.length} {com.length === 1 ? 'commit' : 'commits'}</button></li>}</ul>
}
export function WrittenIn({ c }: { c: Card }) {
  const list = thingsOf(useAppState(), c.spaceId, 'doc').filter(d => (d.data.links as string[] | undefined)?.includes(`card:${c.id}`))
  return list.length ? <div className="waitlist"><p><span>In</span>{list.map(d => <button key={d.id} className="wlink" onClick={() => { setUI({ card: null }); go(`d-${d.id}`) }}>{d.name || 'Untitled'}</button>)}</p></div> : null
}
export { saysRepeat }
