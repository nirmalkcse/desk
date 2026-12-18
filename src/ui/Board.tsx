import { useMemo, useRef, useState } from 'react'
import {
  DndContext, DragOverlay, KeyboardSensor, PointerSensor, TouchSensor, closestCorners, useDroppable, useSensor, useSensors,
  type DragEndEvent, type DragOverEvent, type DragStartEvent,
} from '@dnd-kit/core'
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { Column, ID } from '../lib/types'
import { activeSprint, addCard, addColumn, cardById, cardsIn, colsOf, deleteColumn, getState, moveCard, renameColumn, setWip, undo } from '../lib/store'
import { SprintBar } from './agile'
import { Windowed } from './Windowed'
import { addOnSheet, onSheet, sheetOn, Trace, useSeen } from './trace'
import { useLook, useShown } from './look'
import { isEmpty } from '../lib/query'
import { feel, pulse } from '../lib/feel'
import { CardFace } from './cards'
import { Icon, shake, Roll } from './bits'
import { setUI, toast } from './ui'

function SortableCard({ id, i }: { id: ID; i: number }) {
  const c = cardById(useSeen(), id)
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, attributes: { role: 'group', roleDescription: 'card' } })
  if (!c) return null
  return (
    <div ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} {...attributes} {...listeners}
      aria-label={c.title} onClick={() => setUI({ card: id })}
      onKeyDown={e => { listeners?.onKeyDown?.(e); if (e.key === 'Enter' && !e.defaultPrevented) setUI({ card: id }) }}>
      <CardFace c={c} ghost={isDragging} i={i} />
    </div>
  )
}

function ColumnHead({ col, count, total }: { col: Column; count: number; total: number }) {
  const [edit, setEdit] = useState(false)
  const [wipEdit, setWipEdit] = useState(false)
  const over = col.wip != null && total > col.wip
  const friday = new Date().getDay() === 5 && new Date().getHours() >= 17
  const name = col.done && friday && col.name === 'Done' ? 'Done done' : col.name
  return (
    <div className="col-h">
      {edit
        ? <input autoFocus defaultValue={col.name} aria-label="Column name"
            onBlur={e => { renameColumn(col.id, e.target.value.trim() || col.name); setEdit(false) }}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur() }} />
        : <span onDoubleClick={() => setEdit(true)} title="Double-click to rename">{name}</span>}
      {!edit && !wipEdit && (
        <button className={'c num wip' + (over ? ' over' : '')} title={col.done ? '' : `Set a work-in-progress limit${total !== count ? ` (${total} cards in this column in total)` : ''}`} disabled={col.done}
          onClick={() => setWipEdit(true)}><Roll v={col.wip != null ? `${total}/${col.wip}` : count} /></button>
      )}
      {wipEdit && <input type="number" min="0" max="99" autoFocus aria-label="Work-in-progress limit (empty for none)" defaultValue={col.wip ?? ''} style={{ width: 64 }}
        onBlur={e => { const v = e.target.value.trim(); setWip(col.id, v === '' || Number(v) <= 0 ? null : Math.round(Number(v))); setWipEdit(false) }}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur() }} />}
      {!edit && !col.done && (
        <button className="icon" aria-label={`Delete column ${col.name}`} title="Delete column (cards move to the first column)"
          onClick={() => { deleteColumn(col.id); toast(`Column “${col.name}” removed`, undo) }}><Icon n="x" s={15} /></button>
      )}
    </div>
  )
}

function InlineAdd({ col }: { col: Column }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  if (!open) return <button className="col-add" onClick={() => setOpen(true)}><Icon n="plus" s={16} /> Add card</button>
  const add = () => {
    const v = ref.current?.value.trim() ?? ''
    if (!v) { shake(ref.current); return }
    if (!addOnSheet(col.spaceId, col.id, v)) addCard({ title: v, spaceId: col.spaceId, columnId: col.id, atEnd: true })
    if (ref.current) ref.current.value = ''
  }
  return (
    <div className="inline-add">
      <textarea ref={ref} autoFocus placeholder="What needs doing?" aria-label="New card title"
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); add() } if (e.key === 'Escape') setOpen(false) }}
        onBlur={e => { if (!e.target.value.trim()) setOpen(false) }} />
      <div style={{ display: 'flex', gap: 6 }}>
        <button className="btn primary" onMouseDown={e => e.preventDefault()} onClick={add}>Add</button>
        <button className="btn ghost" onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </div>
  )
}

function ColumnBox({ col, ids }: { col: Column; ids: ID[] }) {
  const { setNodeRef, isOver } = useDroppable({ id: col.id })
  const total = cardsIn(useSeen(), col.id).length
  return (
    <section className="col" aria-label={col.name} data-drop={`col:${col.id}`}>
      <ColumnHead col={col} count={ids.length} total={total} />
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <div ref={setNodeRef} className={'col-list' + (isOver ? ' over' : '')}>
          <Windowed keys={ids} guess={74} gap={10} from={60} row={(id, i) => <SortableCard id={id} i={i} />} />
          {!ids.length && <div className="empty-col">{col.done ? 'Finished cards land here' : 'Drop cards here'}</div>}
        </div>
      </SortableContext>
      {!col.done && <InlineAdd col={col} />}
    </section>
  )
}

function NewColumn({ spaceId }: { spaceId: ID }) {
  const [open, setOpen] = useState(false)
  if (!open) return <button className="col-add col-new" onClick={() => setOpen(true)}><Icon n="plus" s={16} /> Add column</button>
  return (
    <form className="col col-new" onSubmit={e => {
      e.preventDefault()
      const inp = e.currentTarget.elements[0] as HTMLInputElement
      if (!inp.value.trim()) return shake(inp)
      addColumn(spaceId, inp.value); setOpen(false)
    }}>
      <input className="input" autoFocus placeholder="Column name" aria-label="Column name" onBlur={e => { if (!e.target.value.trim()) setOpen(false) }} onKeyDown={e => { if (e.key === 'Escape') setOpen(false) }} />
    </form>
  )
}

export function Board({ spaceId }: { spaceId: ID }) { return <Trace space={spaceId}><BoardIn spaceId={spaceId} /></Trace> }
function BoardIn({ spaceId }: { spaceId: ID }) {
  const s = useSeen(), tracing = !!sheetOn(spaceId)
  const cols = colsOf(s, spaceId), shown = useShown(s, spaceId), narrowed = !isEmpty(useLook(spaceId).filter)
  const [showAll, setShowAll] = useState(false)
  const team = s.spaces.find(x => x.id === spaceId)?.mode === 'team'
  const sprint = team && !showAll ? activeSprint(s, spaceId) : undefined
  const base = useMemo(() => Object.fromEntries(cols.map(c => [c.id, cardsIn(s, c.id).filter(x => (!sprint || x.sprintId === sprint.id) && shown(x)).map(x => x.id)])) as Record<ID, ID[]>, [s, spaceId, sprint, shown]) // eslint-disable-line
  const [drag, setDrag] = useState<Record<ID, ID[]> | null>(null)
  const [active, setActive] = useState<ID | null>(null)
  const view = drag ?? base
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const colOf = (id: ID, v = view) => (id in v ? id : Object.keys(v).find(k => v[k].includes(id)))

  const onStart = (e: DragStartEvent) => { setActive(String(e.active.id)); setDrag(base) }
  const onOver = ({ active, over }: DragOverEvent) => {
    if (!over) return
    const a = String(active.id), o = String(over.id)
    setDrag(prev => {
      const p = prev ?? base
      const from = colOf(a, p), to = colOf(o, p)
      if (!from || !to || from === to) return p
      const toItems = [...p[to]]
      const at = o in p ? toItems.length : Math.max(0, toItems.indexOf(o))
      toItems.splice(at, 0, a)
      return { ...p, [from]: p[from].filter(x => x !== a), [to]: toItems }
    })
  }
  const onEnd = ({ active, over }: DragEndEvent) => {
    const a = String(active.id)
    const to = over ? colOf(String(over.id)) : undefined
    if (to) {
      let list = view[to]
      const o = String(over!.id)
      if (o !== a && !(o in view)) list = arrayMove(list, list.indexOf(a), list.indexOf(o))
      const idx = list.indexOf(a)
      const from = colOf(a, base)
      if (from !== to || base[to].indexOf(a) !== idx) {
        // With a sprint filter, convert the visible index to a position among all cards in the column.
        const all = cardsIn(tracing ? s : getState(), to).map(c => c.id).filter(x => x !== a)
        const before = list[idx - 1]
        if (tracing) { const l = list.filter(x => x !== a), p = cardById(s, l[idx - 1]), n = cardById(s, l[idx]); onSheet(a, { columnId: to, order: p && n ? (p.order + n.order) / 2 : p ? p.order + 1 : n ? n.order - 1 : 0 }) } else moveCard(a, to, before ? all.indexOf(before) + 1 : (sprint || narrowed) && list[idx + 1] ? all.indexOf(list[idx + 1]) : 0)
        feel('drop')
        requestAnimationFrame(() => pulse(document.querySelector(`.board [data-card-id="${a}"]`), 'settle'))
        const col = cols.find(c => c.id === to)
        const n = cardsIn(getState(), to).length
        if (from !== to && col?.wip != null && n > col.wip) toast(`${col.name} over limit · ${n}/${col.wip}`, undo)
      }
    }
    setDrag(null); setActive(null)
  }
  const activeCard = active ? cardById(s, active) : undefined

  return (
    <>
    {team && <SprintBar spaceId={spaceId} showAll={showAll} setShowAll={setShowAll} />}
    <DndContext sensors={sensors} collisionDetection={closestCorners} onDragStart={onStart} onDragOver={onOver} onDragEnd={onEnd} onDragCancel={() => { setDrag(null); setActive(null) }}>
      <div className="board">
        {cols.map(col => <ColumnBox key={col.id} col={col} ids={view[col.id] ?? []} />)}
        <NewColumn spaceId={spaceId} />
      </div>
      <DragOverlay dropAnimation={{ duration: 260, easing: 'cubic-bezier(.34,1.3,.64,1)' }}>
        {activeCard && <CardFace c={activeCard} lift />}
      </DragOverlay>
    </DndContext>
    </>
  )
}
