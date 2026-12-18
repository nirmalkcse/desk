/* Requests from outside: making the form, filling it in, and seeing how it's going. */
import { useEffect, useState, type ReactNode } from 'react'
import { api, ApiError } from '../lib/auth'
import { formatDue } from '../lib/dates'
import { addThing, colsOf, deleteThing, thingsOf, uid, undo, updateThing, useAppState } from '../lib/store'
import { getAuth } from '../lib/auth'
import type { ID, Thing } from '../lib/types'
import { feel, SWITCH } from '../lib/feel'
import { HoldButton, Icon } from './bits'
import { Wordmark } from './Logo'
import { why } from './signin'
import { toast } from './ui'
import { Wait } from './States'

interface Q { id: ID; label: string; type: 'text' | 'long' | 'choice' | 'date' | 'number'; options?: string[]; need?: boolean; field?: string | null }
const TYPES: [Q['type'], string][] = [['text', 'Short answer'], ['long', 'Long answer'], ['choice', 'Choices'], ['date', 'Date'], ['number', 'Number']]

function FormEdit({ f }: { f: Thing }) {
  const s = useAppState(), sp = s.spaces.find(x => x.id === f.spaceId)!, qs = (f.data.questions ?? []) as Q[], save = (q: Q[]) => updateThing(f.id, { data: { questions: q } }), one = (id: ID, p: Partial<Q>) => save(qs.map(q => (q.id === id ? { ...q, ...p } : q))), link = `${location.origin}${location.pathname}#form-${f.id}`
  return (
    <article className="goal formed">
      <div className="goal-b" style={{ paddingTop: 16 }}>
        <div className="row-c start"><input className="input" value={f.name} placeholder="What is this for?" aria-label="Form name" onChange={e => updateThing(f.id, { name: e.target.value.slice(0, 120) })} /><label className="set fopen"><input type="checkbox" role="switch" {...SWITCH} aria-label="Open" checked={!!f.data.open} disabled={!sp.shared} onChange={e => { updateThing(f.id, { data: { open: e.target.checked } }); feel('tap') }} /></label></div>
        {!sp.shared ? <p className="sub">Share this space first, so there’s somewhere for requests to arrive.</p> : f.data.open ? <div className="row-c start"><input className="input" readOnly value={link} aria-label="Link to the form" onFocus={e => e.target.select()} /><button className="btn" onClick={() => void navigator.clipboard.writeText(link).then(() => toast('Link copied'))}>Copy</button></div> : <p className="sub">Closed. Turn it on and anyone with its link can send a request.</p>}
        <textarea className="input" rows={2} placeholder="A line to welcome people (optional)" aria-label="Introduction" value={f.data.intro ?? ''} onChange={e => updateThing(f.id, { data: { intro: e.target.value.slice(0, 600) } })} />
        <ol className="fqs">{qs.map((q, i) => <li key={q.id}><input className="input" value={q.label} placeholder={i ? 'Question' : 'What do you need?'} aria-label={`Question ${i + 1}`} onChange={e => one(q.id, { label: e.target.value.slice(0, 200) })} /><select aria-label="Kind of answer" value={q.type} onChange={e => one(q.id, { type: e.target.value as Q['type'] })}>{TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <label className="slip-u"><input type="checkbox" checked={!!q.need} onChange={e => one(q.id, { need: e.target.checked })} />Needed</label>{i > 0 && <button className="icon" aria-label="Remove question" onClick={() => save(qs.filter(x => x.id !== q.id))}><Icon n="x" s={14} /></button>}
          {q.type === 'choice' && <input className="input wide" placeholder="Choices, separated by commas" aria-label="Choices" defaultValue={q.options?.join(', ')} onBlur={e => one(q.id, { options: e.target.value.split(',').map(x => x.trim()).filter(Boolean).slice(0, 30) })} />}
          {i > 0 && (sp.fields?.length || q.type === 'date') ? <label className="sub wide">Put the answer in <select value={q.field ?? ''} onChange={e => one(q.id, { field: e.target.value || null })}><option value="">the notes</option>{q.type === 'date' && <option value="due">the due date</option>}{sp.fields?.filter(x => ['text', 'number', 'link', 'date'].includes(x.type)).map(x => <option key={x.id} value={`f:${x.id}`}>{x.name}</option>)}</select></label> : null}</li>)}</ol>
        <div className="row-c start"><button className="btn" onClick={() => save([...qs, { id: uid().slice(0, 8), label: '', type: 'text' }])}><Icon n="plus" s={14} />Question</button><label className="sub">Goes to <select value={f.data.columnId ?? ''} onChange={e => updateThing(f.id, { data: { columnId: e.target.value || null } })}>{colsOf(s, f.spaceId!).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label><span className="grow" /><HoldButton onDone={() => { deleteThing(f.id); toast('Form removed. Its cards stay.', undo) }}>Hold to remove</HoldButton></div>
      </div>
    </article>
  )
}
export function Forms({ spaceId }: { spaceId: ID }) {
  const s = useAppState(), list = thingsOf(s, spaceId, 'form')
  return <section className="sec"><h2>Requests{list.length > 0 && <span className="c num">{list.length}</span>}<button className="sec-act" onClick={() => { addThing('form', spaceId, 'Ask us for something', { open: false, intro: '', questions: [{ id: uid().slice(0, 8), label: 'What do you need?', type: 'text', need: true }, { id: uid().slice(0, 8), label: 'Tell us more', type: 'long' }], columnId: colsOf(s, spaceId)[0]?.id ?? null }, getAuth()?.user.id); feel('tap') }}>New form</button></h2>{list.map(f => <FormEdit key={f.id} f={f} />)}{!list.length && <p className="sub">Give clients or other teams a page to ask from. Each request becomes a card, and they can see how it’s going.</p>}</section>
}

const Sheet = ({ children }: { children: ReactNode }) => <div className="gate"><div className="dialog formp">{children}<a className="made" href="#desk"><Wordmark height={14} /></a></div></div>
/** #form-<id>: what someone outside sees. */
export function FormPage({ id }: { id: ID }) {
  const [f, setF] = useState<{ name: string; intro: string; questions: Q[] } | null>(null), [err, setErr] = useState(''), [v, setV] = useState<Record<string, string>>({}), [name, setName] = useState(''), [web, setWeb] = useState(''), [sent, setSent] = useState<string | null>(null), [busy, setBusy] = useState(false)
  useEffect(() => { api<typeof f>(`forms/${id}`).then(setF, e => setErr(e instanceof ApiError && e.status === 404 ? 'This form is closed.' : why(e))) }, [id])
  if (sent) { const l = `${location.origin}${location.pathname}#ask-${sent}`; return <Sheet><h2>Thank you. It’s with them now.</h2><p className="sub">Keep this link to see how it’s going. Only people who have it can.</p><div className="row-c start"><input className="input" readOnly value={l} aria-label="Your link" onFocus={e => e.target.select()} /><button className="btn primary" onClick={() => void navigator.clipboard.writeText(l).then(() => toast('Link copied'))}>Copy</button></div></Sheet> }
  if (err) return <Sheet><h2>{err}</h2></Sheet>
  if (!f) return <Sheet><Wait label="Opening the form" /></Sheet>
  const set = (q: Q) => (e: { target: { value: string } }) => setV({ ...v, [q.id]: e.target.value })
  return <Sheet><form className="acct" onSubmit={e => { e.preventDefault(); setBusy(true); api<{ token: string }>(`forms/${id}`, 'POST', { answers: v, name, website: web }).then(r => { feel('success'); setSent(r.token) }, x => toast(x instanceof ApiError && x.code === 'missing' ? 'A needed answer is missing' : why(x))).finally(() => setBusy(false)) }}>
    <h2>{f.name}</h2>{f.intro && <p className="sub">{f.intro}</p>}
    {f.questions.map(q => <label key={q.id} className="fq"><span>{q.label}{q.need && <i aria-label="needed"> *</i>}</span>{q.type === 'long' ? <textarea className="input" rows={4} required={q.need} value={v[q.id] ?? ''} onChange={set(q)} /> : q.type === 'choice' ? <select className="input" required={q.need} value={v[q.id] ?? ''} onChange={set(q)}><option value="" />{q.options?.map(o => <option key={o}>{o}</option>)}</select> : <input className="input" type={q.type === 'text' ? 'text' : q.type} required={q.need} value={v[q.id] ?? ''} onChange={set(q)} />}</label>)}
    <label className="fq"><span>Your name</span><input className="input" autoComplete="name" value={name} onChange={e => setName(e.target.value)} /></label><input className="hp" tabIndex={-1} autoComplete="off" aria-hidden="true" value={web} onChange={e => setWeb(e.target.value)} />
    <button className="btn primary wide" disabled={busy}>{busy ? 'Sending…' : 'Send'}</button></form></Sheet>
}
/** #ask-<token>: how it's going. */
export function AskPage({ token }: { token: string }) {
  const [a, setA] = useState<{ title: string | null; state: 'received' | 'working' | 'done' | 'closed'; at: number; due: string | null } | null>(null), [err, setErr] = useState('')
  useEffect(() => { const go = () => void api<typeof a>(`asks/${token}`).then(setA, e => setErr(why(e))); go(); const t = setInterval(go, 30_000); return () => clearInterval(t) }, [token])
  if (err) return <Sheet><h2>This link doesn’t lead anywhere.</h2></Sheet>
  if (!a) return <Sheet><Wait label="Looking it up" /></Sheet>
  const steps = ['received', 'working', 'done'], at = steps.indexOf(a.state)
  return <Sheet><h2>{a.title ?? 'Your request'}</h2>{a.state === 'closed' ? <p className="sub">This one was closed.</p> : <ol className="asteps">{['Received', 'Being worked on', 'Done'].map((l, i) => <li key={l} className={i < at ? 'past' : i === at ? 'now' : ''}>{l}</li>)}</ol>}<p className="sub">Sent {new Date(a.at).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}{a.due && ` · expected ${formatDue(a.due)}`}</p></Sheet>
}
