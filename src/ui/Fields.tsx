/* What a space keeps about each card beyond the usual: a customer, an estimate, a link to the ticket. */
import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { setFields, uid, undo, updateCard, useAppState } from '../lib/store'
import { formatDue } from '../lib/dates'
import { membersOf, useSync } from '../lib/sync'
import type { Card, Field, FieldType, FieldValue, ID } from '../lib/types'
import { HoldButton, Icon, lab } from './bits'
import { toast } from './ui'

const TYPES: [FieldType, string][] = [['text', 'Text'], ['number', 'Number'], ['select', 'Choices'], ['date', 'Date'], ['person', 'Person'], ['check', 'Yes or no'], ['link', 'Link']]
export const key = (f: Field) => `f:${f.id}` as const
const safe = (u: string) => (/^https?:\/\//i.test(u) ? u : /^[\w-]+(\.[\w-]+)+/.test(u) ? `https://${u}` : '')

/** How a value reads. */
export function shows(f: Field, v: FieldValue | undefined, spaceId: ID | null): ReactNode {
  if (v === null || v === undefined || v === '') return ''
  if (f.type === 'select') { const o = f.options?.find(o => o.id === v); return o ? <span className="fval"><i className="dot round" style={{ background: lab(o.color) }} />{o.name}</span> : '' }
  if (f.type === 'person') return spaceId ? membersOf(spaceId).find(m => m.id === v)?.name ?? 'Someone' : ''
  if (f.type === 'date') return formatDue(String(v))
  if (f.type === 'check') return v ? 'Yes' : ''
  if (f.type === 'number') return `${Number(v).toLocaleString()}${f.unit ? ` ${f.unit}` : ''}`
  if (f.type === 'link') { const u = safe(String(v)); return u ? <a href={u} target="_blank" rel="noreferrer noopener" onClick={e => e.stopPropagation()}>{u.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40)}</a> : String(v) }
  return String(v)
}
/** Change one, in place. */
export function FieldInput({ f, c, bare }: { f: Field; c: Card; bare?: boolean }) {
  useSync(); const v = c[key(f)], set = (x: FieldValue) => updateCard(c.id, { [key(f)]: x })
  const common = { 'aria-label': f.name, className: bare ? 'cell' : 'finput' }
  if (f.type === 'select') return <select {...common} value={String(v ?? '')} onChange={e => set(e.target.value || null)}><option value=""></option>{f.options?.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
  if (f.type === 'person') return <select {...common} value={String(v ?? '')} onChange={e => set(e.target.value || null)}><option value=""></option>{(c.spaceId ? membersOf(c.spaceId) : []).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
  if (f.type === 'check') return <input type="checkbox" aria-label={f.name} checked={!!v} onChange={e => set(e.target.checked)} />
  if (f.type === 'date') return <input {...common} type="date" value={String(v ?? '')} onChange={e => set(e.target.value || null)} />
  return <input {...common} key={String(v)} type={f.type === 'number' ? 'number' : 'text'} step="any" defaultValue={String(v ?? '')} onBlur={e => { const t = e.target.value.trim(), x = f.type === 'number' ? (t === '' || Number.isNaN(Number(t)) ? null : Number(t)) : t.slice(0, 2000) || null; if (x !== (v ?? null)) set(x) }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.stopPropagation(); e.currentTarget.value = String(v ?? ''); e.currentTarget.blur() } }} />
}
/** All of a card's fields, in the open card. */
export function CardFields({ c }: { c: Card }) {
  const sp = useAppState().spaces.find(x => x.id === c.spaceId)
  if (!sp?.fields?.length) return null
  return <dl className="fields">{sp.fields.map(f => <div key={f.id}><dt>{f.name}</dt><dd><FieldInput f={f} c={c} />{f.type === 'link' && c[key(f)] ? shows(f, c[key(f)], c.spaceId) : f.unit && c[key(f)] != null ? <small>{f.unit}</small> : null}</dd></div>)}</dl>
}
export function FieldsDialog({ spaceId, close }: { spaceId: ID; close: () => void }) {
  const fields = useAppState().spaces.find(x => x.id === spaceId)?.fields ?? [], [open, setOpen] = useState<ID | null>(null), save = (l: Field[]) => setFields(spaceId, l), one = (id: ID, p: Partial<Field>) => save(fields.map(f => (f.id === id ? { ...f, ...p } : f)))
  return createPortal(
    <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) close() }} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); close() } }}>
      <div className="dialog" role="dialog" aria-label="Fields">
        <h2>Fields</h2><p className="sub">Extra things to keep on every card here. They show in the card, the table, and filters.</p>
        <ul className="flist">{fields.map((f, i) => <li key={f.id}>
          <input className="input" value={f.name} aria-label="Field name" autoFocus={open === f.id && !f.name} onChange={e => one(f.id, { name: e.target.value.slice(0, 60) })} />
          <select value={f.type} aria-label="Type" onChange={e => one(f.id, { type: e.target.value as FieldType, ...(e.target.value === 'select' && !f.options ? { options: [] } : {}) })}>{TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <button className="icon" aria-label={`Move ${f.name} up`} disabled={!i} onClick={() => { const l = [...fields]; [l[i - 1], l[i]] = [l[i], l[i - 1]]; save(l) }}>↑</button>
          <HoldButton ms={600} onDone={() => { save(fields.filter(x => x.id !== f.id)); toast(`${f.name || 'Field'} removed`, undo) }}><Icon n="x" s={14} /></HoldButton>
          {f.type === 'select' && <div className="fopts">{f.options?.map(o => <span key={o.id} className="fopt"><button className="dot round" style={{ background: lab(o.color) }} aria-label={`Colour of ${o.name}`} onClick={() => one(f.id, { options: f.options!.map(x => (x.id === o.id ? { ...x, color: (x.color + 1) % 8 } : x)) })} /><input value={o.name} aria-label="Choice" onChange={e => one(f.id, { options: f.options!.map(x => (x.id === o.id ? { ...x, name: e.target.value.slice(0, 60) } : x)) })} /><button aria-label={`Remove ${o.name}`} onClick={() => one(f.id, { options: f.options!.filter(x => x.id !== o.id) })}>×</button></span>)}
            <form onSubmit={e => { e.preventDefault(); const i = e.currentTarget.elements[0] as HTMLInputElement, n = i.value.trim(); if (!n) return; one(f.id, { options: [...(f.options ?? []), { id: uid().slice(0, 8), name: n, color: (f.options?.length ?? 0) % 8 }] }); i.value = '' }}><input placeholder="Add a choice" aria-label="Add a choice" /></form></div>}
          {f.type === 'number' && <input className="funit" placeholder="Unit" aria-label="Unit" value={f.unit ?? ''} onChange={e => one(f.id, { unit: e.target.value.slice(0, 12) })} />}
        </li>)}</ul>
        <div className="row-c start">{fields.length < 40 && <button className="btn" onClick={() => { const id = uid().slice(0, 8); save([...fields, { id, name: '', type: 'text' }]); setOpen(id) }}><Icon n="plus" s={15} />Add a field</button>}<span className="grow" /><button className="btn primary" onClick={() => { if (fields.some(f => !f.name.trim())) save(fields.filter(f => f.name.trim())); close() }}>Done</button></div>
      </div>
    </div>, document.body)
}
