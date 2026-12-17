/* What was decided, why, and what would change your mind. Shown in the overview and on the cards it's about. */
import { useState } from 'react'
import { saysUnless, tripped, type Unless } from '../lib/decide'
import { addThing, cardById, cardsOf, deleteThing, thingsOf, undo, updateThing, useAppState } from '../lib/store'
import { getAuth } from '../lib/auth'
import { membersOf } from '../lib/sync'
import type { ID, Thing } from '../lib/types'
import { feel } from '../lib/feel'
import { ago, HoldButton, Icon, shake } from './bits'
import { setUI, toast } from './ui'

function Decision({ d }: { d: Thing }) {
  const s = useAppState(), again = tripped(s, d), by = d.spaceId && d.by ? membersOf(d.spaceId).find(m => m.id === d.by)?.name : undefined, cards = ((d.data.cards ?? []) as ID[]).map(id => cardById(s, id)).filter(c => !!c)
  return (
    <article className={'decision' + (again ? ' again' : '')}>
      {again && <p className="d-again"><b>Back on the table.</b> {again.why}.</p>}
      <p className="d-n">{d.name}{d.data.unless && <em>, {saysUnless(s, d.data.unless)}</em>}</p>
      {d.data.why && <p className="d-w">{d.data.why}</p>}
      <footer>{[by, ago(d.createdAt)].filter(Boolean).join(' · ')}{cards.map(c => <button key={c!.id} className="linkish quiet" onClick={() => setUI({ card: c!.id })}>{c!.title}</button>)}<span className="grow" />
        {again ? <><button className="un-link" onClick={() => { updateThing(d.id, { data: { held: again.key } }); feel('success'); toast('It still holds', undo) }}><Icon n="checks" s={14} />It still holds</button><button className="un-link" onClick={() => { updateThing(d.id, { archivedAt: Date.now() }); toast('Open again. Decide afresh when you’re ready.', undo) }}>Decide again</button></>
          : <HoldButton ms={600} onDone={() => { deleteThing(d.id); toast('Decision removed', undo) }}><Icon n="x" s={13} /></HoldButton>}</footer>
    </article>
  )
}
export function Decide({ spaceId, card, done }: { spaceId: ID; card?: ID; done: () => void }) {
  const s = useAppState(), [what, setWhat] = useState(''), [why, setWhy] = useState(''), [kind, setKind] = useState<'' | Unless['kind']>(''), [ref, setRef] = useState(card ?? ''), [text, setText] = useState('')
  const open = cardsOf(s, spaceId).filter(c => !c.doneAt).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 200), goals = thingsOf(s, spaceId, 'goal').filter(g => g.data.due)
  const save = () => {
    const u: Unless | null = kind === 'date-moves' && ref ? { kind, card: ref, was: cardById(s, ref)?.due ?? null } : kind === 'card-late' && ref ? { kind, card: ref } : kind === 'goal-late' && ref ? { kind, goal: ref } : kind === 'review' && text ? { kind, on: text } : kind === 'words' && text.trim() ? { kind, text: text.trim().slice(0, 200) } : null
    addThing('decision', spaceId, what.trim().slice(0, 200), { why: why.trim().slice(0, 2000), unless: u, cards: card ? [card] : u && 'card' in u ? [u.card] : [] }, getAuth()?.user.id); feel('pen'); toast('Decided', undo); done()
  }
  return (
    <form className="decide" onSubmit={e => { e.preventDefault(); if (!what.trim()) return shake(e.currentTarget.elements[0] as HTMLElement); save() }}>
      <input className="input" autoFocus placeholder="We decided to…" aria-label="What was decided" maxLength={200} value={what} onChange={e => setWhat(e.target.value)} />
      <textarea className="input" rows={2} placeholder="Because…" aria-label="Why" value={why} onChange={e => setWhy(e.target.value)} />
      <div className="row-c start"><select aria-label="What would change it" value={kind} onChange={e => { setKind(e.target.value as ''); setText(''); setRef(card ?? '') }}><option value="">No matter what</option><option value="date-moves">Unless a date moves</option><option value="card-late">Unless something runs late</option>{goals.length > 0 && <option value="goal-late">Unless a goal slips</option>}<option value="review">Until a day</option><option value="words">Unless something else…</option></select>
        {(kind === 'date-moves' || kind === 'card-late') && <select aria-label="Which card" value={ref} onChange={e => setRef(e.target.value)}><option value="">Which one?</option>{open.map(c => <option key={c.id} value={c.id}>{c.title.slice(0, 60) || 'Untitled'}</option>)}</select>}
        {kind === 'goal-late' && <select aria-label="Which goal" value={ref} onChange={e => setRef(e.target.value)}><option value="">Which one?</option>{goals.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select>}
        {kind === 'review' && <input type="date" className="input gdate" aria-label="Which day" value={text} onChange={e => setText(e.target.value)} />}{kind === 'words' && <input className="input" aria-label="Unless what" placeholder="the budget changes" value={text} onChange={e => setText(e.target.value)} />}
        <span className="grow" /><button className="btn ghost" type="button" onClick={done}>Cancel</button><button className="btn primary">Decided</button></div>
    </form>
  )
}
export function Decisions({ spaceId }: { spaceId: ID }) {
  const s = useAppState(), [add, setAdd] = useState(false), list = [...thingsOf(s, spaceId, 'decision')].sort((a, b) => Number(!!tripped(s, b)) - Number(!!tripped(s, a)) || b.createdAt - a.createdAt)
  return <section className="sec"><h2>Decisions{list.length > 0 && <span className="c num">{list.length}</span>}<button className="sec-act" onClick={() => setAdd(!add)}>Record one</button></h2>{add && <Decide spaceId={spaceId} done={() => setAdd(false)} />}{list.map(d => <Decision key={d.id} d={d} />)}{!list.length && !add && <p className="sub">What you chose and why, so nobody has to ask again. If the reason stops being true, it comes back.</p>}</section>
}
/** On a card: the decisions it lives under. */
export function CardDecisions({ spaceId, card }: { spaceId: ID; card: ID }) {
  const s = useAppState(), list = thingsOf(s, spaceId, 'decision').filter(d => (d.data.cards as ID[] | undefined)?.includes(card))
  return list.length ? <div className="cdec">{list.map(d => <Decision key={d.id} d={d} />)}</div> : null
}
