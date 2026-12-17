/*
 * One quiet line above a busy space: narrow it down, group it, and keep a way of looking that's useful.
 * Nothing here shows until a space is big enough to need it.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { isEmpty, type Filter } from '../lib/query'
import { addThing, deleteThing, thingsOf, undo, updateThing, useAppState } from '../lib/store'
import { getAuth } from '../lib/auth'
import { membersOf, useSync } from '../lib/sync'
import type { ID, View } from '../lib/types'
import { PRIORITY } from './agile'
import { Icon, lab, LABEL_NAMES } from './bits'
import { FieldsDialog } from './Fields'
import { setFilter, setLook, useLook } from './look'
import { TraceStart } from './trace'
import { toast } from './ui'
import { feel } from '../lib/feel'

export function Menu({ label, on, children, wide, name }: { label: ReactNode; on?: boolean; children: (close: () => void) => ReactNode; wide?: boolean; name?: string }) {
  const [open, setOpen] = useState(false), ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const off = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }, esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false) } }
    addEventListener('pointerdown', off, true); addEventListener('keydown', esc, true); return () => { removeEventListener('pointerdown', off, true); removeEventListener('keydown', esc, true) }
  }, [open])
  return <span className="vmenu" ref={ref}><button className={'vb' + (on ? ' on' : '')} aria-expanded={open} aria-label={name} onClick={() => setOpen(!open)}>{label}</button>{open && <div className={'pop vpop' + (wide ? ' wide' : '')}>{children(() => setOpen(false))}</div>}</span>
}
const flip = <T,>(l: T[] | undefined, v: T) => (l?.includes(v) ? l.filter(x => x !== v) : [...(l ?? []), v])
const Chip = ({ on, pick, children }: { on: boolean; pick: () => void; children: ReactNode }) => <button className={'pickchip' + (on ? ' on' : '')} aria-pressed={on} onClick={pick}>{children}</button>

export function ViewBar({ spaceId, view, setView, canGroup }: { spaceId: ID; view: View; setView: (v: View) => void; canGroup: boolean }) {
  useSync(); const s = useAppState(), look = useLook(spaceId), f = look.filter, sp = s.spaces.find(x => x.id === spaceId), people = membersOf(spaceId), goals = thingsOf(s, spaceId, 'goal'), views = thingsOf(s, spaceId, 'view'), fields = sp?.fields ?? [], [edit, setEdit] = useState(false)
  if (!sp) return null
  const set = (p: Filter) => { setFilter(spaceId, p); feel('tap') }, empty = isEmpty(f), n = Object.entries(f).filter(([k, v]) => k !== 'q' && (Array.isArray(v) ? v.length : typeof v === 'object' ? !isEmpty({ f: v } as Filter) : v)).length
  const Row = (t: string, c: ReactNode) => <div className="frow"><span>{t}</span><div className="chips">{c}</div></div>
  const groups: [string, string][] = [['', 'Column'], ...(people.length ? [['who', 'Person'] as [string, string]] : []), ['priority', 'Priority'], ...(goals.length ? [['goal', 'Goal'] as [string, string]] : []), ...fields.filter(x => ['select', 'person', 'check'].includes(x.type)).map(x => [`f:${x.id}`, x.name] as [string, string])]
  const sorts: [string, string][] = [['', 'My order'], ['due', 'Date'], ['priority', 'Priority'], ['title', 'Name'], ['updated', 'Last changed'], ...fields.map(x => [`f:${x.id}`, x.name] as [string, string])]
  const now = views.find(v => JSON.stringify(v.data.look) === JSON.stringify(look) && v.data.view === view)
  return (
    <div className="viewbar">
      <label className="vb-q"><Icon n="search" s={14} /><input value={f.q ?? ''} placeholder="Find here" aria-label="Find in this space" onChange={e => setFilter(spaceId, { q: e.target.value })} onKeyDown={e => { if (e.key === 'Escape') { setFilter(spaceId, { q: '' }); e.currentTarget.blur() } }} /></label>
      <Menu wide name="Filter" on={n > 0} label={<>Filter{n > 0 && <b className="num">{n}</b>}</>}>{() => <div className="filter">
        {people.length > 0 && Row('Who', <><Chip on={!!f.who?.includes('me')} pick={() => set({ who: flip(f.who, 'me') })}>Me</Chip><Chip on={!!f.who?.includes('none')} pick={() => set({ who: flip(f.who, 'none') })}>Nobody yet</Chip>{people.filter(p => p.id !== getAuth()?.user.id).slice(0, 14).map(p => <Chip key={p.id} on={!!f.who?.includes(p.id)} pick={() => set({ who: flip(f.who, p.id) })}>{p.name}</Chip>)}</>)}
        {Row('When', ([['late', 'Late'], ['today', 'Today'], ['week', 'This week'], ['none', 'No date']] as const).map(([k, l]) => <Chip key={k} on={f.due === k} pick={() => set({ due: f.due === k ? undefined : k })}>{l}</Chip>))}
        {Row('State', ([['open', 'Open'], ['done', 'Finished'], ['blocked', 'Waiting']] as const).map(([k, l]) => <Chip key={k} on={f.state === k} pick={() => set({ state: f.state === k ? undefined : k })}>{l}</Chip>))}
        {Row('Priority', [4, 3, 2, 1].map(p => <Chip key={p} on={!!f.priority?.includes(p)} pick={() => set({ priority: flip(f.priority, p) })}>{PRIORITY[p]}</Chip>))}
        {Row('Label', LABEL_NAMES.map((l, i) => <Chip key={l} on={!!f.labels?.includes(i)} pick={() => set({ labels: flip(f.labels, i) })}><i className="dot round" style={{ background: lab(i) }} />{l}</Chip>))}
        {goals.length > 0 && Row('Goal', <>{goals.map(g => <Chip key={g.id} on={!!f.goal?.includes(g.id)} pick={() => set({ goal: flip(f.goal, g.id) })}>{g.name}</Chip>)}<Chip on={!!f.goal?.includes('none')} pick={() => set({ goal: flip(f.goal, 'none') })}>None</Chip></>)}
        {fields.filter(x => x.type === 'select' || x.type === 'check').map(x => <div key={x.id}>{Row(x.name, x.type === 'check' ? <Chip on={!!f.f?.[x.id]?.includes(true)} pick={() => set({ f: { ...f.f, [x.id]: flip(f.f?.[x.id], true) } })}>Yes</Chip> : x.options?.map(o => <Chip key={o.id} on={!!f.f?.[x.id]?.includes(o.id)} pick={() => set({ f: { ...f.f, [x.id]: flip(f.f?.[x.id], o.id) } })}><i className="dot round" style={{ background: lab(o.color) }} />{o.name}</Chip>))}</div>)}
      </div>}</Menu>
      {canGroup && <Menu name="Group" on={!!look.group} label={<>Group{look.group && <b>{groups.find(g => g[0] === look.group)?.[1]}</b>}</>}>{close => <div className="pick list">{groups.map(([k, l]) => <button key={k} className={(look.group ?? '') === k ? 'on' : ''} onClick={() => { setLook(spaceId, { group: k || undefined }); close() }}>{l}</button>)}</div>}</Menu>}
      {canGroup && <Menu name="Sort" on={!!look.sort} label={<>Sort{look.sort && <b>{sorts.find(x => x[0] === look.sort!.by)?.[1]}</b>}</>}>{close => <div className="pick list">{sorts.map(([k, l]) => <button key={k} className={(look.sort?.by ?? '') === k ? 'on' : ''} onClick={() => { setLook(spaceId, { sort: k ? { by: k, dir: 1 } : undefined }); close() }}>{l}</button>)}</div>}</Menu>}
      {!empty && <button className="vb quiet" onClick={() => setLook(spaceId, { filter: {} })}>Clear</button>}
      {(!empty || look.group || look.sort) && !now && <Menu name="Keep this view" label="Keep this view">{close => <form className="pick give" onSubmit={e => { e.preventDefault(); const n = (e.currentTarget.elements[0] as HTMLInputElement).value.trim(); if (!n) return; addThing('view', spaceId, n, { look, view }, getAuth()?.user.id); toast(`“${n}” kept`, undo); close() }}><input className="input" autoFocus maxLength={60} placeholder="Name it" aria-label="Name this view" /><button className="btn primary wide">Keep</button></form>}</Menu>}
      {(view === 'board' || view === 'timeline') && <TraceStart space={spaceId} />}
      <span className="grow" />
      {views.map(v => <Menu key={v.id} name={v.name} on={now === v} label={v.name}>{close => <div className="pick list"><button onClick={() => { setLook(spaceId, { filter: {}, group: undefined, sort: undefined, ...v.data.look }); setView(v.data.view); close() }}>Show</button><button onClick={() => { updateThing(v.id, { data: { look, view } }); toast('Updated', undo); close() }}>Replace with what I see now</button><button onClick={() => { deleteThing(v.id); toast('View removed', undo); close() }}>Remove</button></div>}</Menu>)}
      <button className="vb quiet" onClick={() => setEdit(true)}>Fields</button>
      {edit && <FieldsDialog spaceId={spaceId} close={() => setEdit(false)} />}
    </div>
  )
}
