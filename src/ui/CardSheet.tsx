/*
 * The lifted card. Opening a card picks it up: it grows out of its own spot on the
 * board into a sheet of paper in the middle of the screen, and goes back to that
 * spot when you put it down. No side panel, no form rows: the card only shows what
 * it has, as pills you can click, and one ＋ for everything else.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Card, LogEvent } from '../lib/types'
import { thingById, archiveCard, cardById, colsOf, liveSpaces, moveCard, sprintsOf, toggleDone, undo, updateCard, uid, useAppState } from '../lib/store'
import { addDays, dateOf, formatDue, formatTime, todayKey } from '../lib/dates'
import { Check, Icon, LABEL_NAMES, ago, lab, useAutoGrow } from './bits'
import { closeCard, setUI, toast, useUI } from './ui'
import { POINTS, PRIORITY } from './agile'
import { GivePick, HandSlip } from './Handover'
import { CardFields } from './Fields'
import { attach, CardFiles, useDrop } from './Files'
import { CardDecisions, Decide } from './Decisions'
import { Code, GoalPick, RepeatPick, saysRepeat, WaitPick, Waits, WrittenIn } from './CardMore'
import { isBlocked } from './look'
import { ApprovePick, ApproveSlip, awaiting } from './Approve'
import { Breakdown, Sparkle } from './ai'
import { canSay, loadMembers, membersOf, syncOf, useSync } from '../lib/sync'
import { getAuth } from '../lib/auth'
import { initials } from '../rooms/me'
import { animate, projectedProgress, rubberband, SPRINGS, VelocityTracker } from '../lib/physics'
import { touchRecent } from '../lib/recent'

/** On a phone the card is a sheet from the bottom you can pull down (docs/design-plan.md §5). */
const asSheet = () => matchMedia('(max-width: 700px)').matches

/** A radius token's value now (it grows where continuous corners are drawn). */
const radius = (t: string) => getComputedStyle(document.documentElement).getPropertyValue(t).trim() || '14px'
/** The card's corner as seen through a scale, so it stays round while the paper grows out of it. */
const cornerAt = (sx: number, sy: number) => { const r = parseFloat(radius('--r-md')); return `${r / sx}px / ${r / sy}px` }

const said: Record<LogEvent['kind'], (t: string) => string> = {
  create: () => 'Created', move: t => `Moved to ${t}`, done: () => 'Finished', reopen: () => 'Reopened',
  archive: () => 'Archived', restore: () => 'Restored', rename: () => 'Renamed', focus: t => `${t} min focus`, assign: () => 'Assigned', handoff: t => t, due: t => (t ? `Due ${formatDue(t)}` : 'No due date'), points: t => (t ? `${t} points` : 'No points'),
}
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const originOf = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-card-id="${CSS.escape(id)}"]`)].find(el => el.offsetParent !== null && !el.closest('.lift'))

/** A pill that opens a small popover right under itself. */
function Pill({ label, icon, children, tone, empty, open, setOpen, name, aria }: { aria?: string; label: ReactNode; icon?: ReactNode; children: ReactNode; tone?: string; empty?: boolean; name: string; open: string | null; setOpen: (v: string | null) => void }) {
  const on = open === name
  return (
    <span className="pill-wrap">
      <button type="button" className={'pill' + (empty ? ' add' : '') + (on ? ' on' : '')} style={tone ? { color: tone } : undefined} aria-expanded={on} aria-label={aria} onClick={() => setOpen(on ? null : name)}>
        {icon}{label}
      </button>
      {on && <div className="pop" role="dialog" aria-label={name} onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(null) } }}>{children}</div>}
    </span>
  )
}

function DuePick({ c, done }: { c: Card; done: () => void }) {
  const t = todayKey()
  const nextMon = addDays(t, ((8 - dateOf(t).getDay()) % 7) || 7)
  const set = (due: string | null) => { updateCard(c.id, { due, ...(due ? {} : { time: null }) }); if (!due) done() }
  return (
    <div className="pick">
      <div className="quick">
        {([['Today', t], ['Tomorrow', addDays(t, 1)], ['Next Monday', nextMon], ['In a week', addDays(t, 7)]] as const).map(([l, k]) => (
          <button key={l} className={c.due === k ? 'on' : ''} onClick={() => { set(k); done() }}>{l}<small>{formatDue(k)}</small></button>
        ))}
      </div>
      <div className="row-c" style={{ justifyContent: 'flex-start', flexWrap: 'nowrap' }}>
        <input type="date" aria-label="Due date" value={c.due ?? ''} onChange={e => set(e.target.value || null)} />
        {c.due && <input type="time" aria-label="Due time" value={c.time ?? ''} onChange={e => updateCard(c.id, { time: e.target.value || null })} />}
      </div>
      {c.due && <button className="clear" onClick={() => set(null)}>Remove date</button>}
    </div>
  )
}

function Where({ c, done }: { c: Card; done: () => void }) {
  const s = useAppState()
  const [sp, setSp] = useState<string | null>(c.spaceId)
  return (
    <div className="pick where">
      <div className="list">
        <button className={!sp ? 'on' : ''} onClick={() => { moveCard(c.id, null, 0, null); done() }}><Icon n="inbox" s={15} />Inbox</button>
        {liveSpaces(s).map(x => <button key={x.id} className={sp === x.id ? 'on' : ''} onClick={() => setSp(x.id)}><i className="dot" style={{ background: lab(x.color) }} />{x.name}<span className="chev">›</span></button>)}
      </div>
      {sp && (
        <div className="list cols">
          {colsOf(s, sp).map(col => <button key={col.id} className={c.columnId === col.id ? 'on' : ''} onClick={() => { moveCard(c.id, col.id, 0); done() }}>{col.name}</button>)}
        </div>
      )}
    </div>
  )
}

function Steps({ c, autoFocus }: { c: Card; autoFocus: boolean }) {
  const [v, setV] = useState('')
  const set = (list: Card['checklist']) => updateCard(c.id, { checklist: list })
  const n = c.checklist.length, k = c.checklist.filter(x => x.done).length
  return (
    <section className="steps-sec">
      {n > 0 && <div className="mini-progress" aria-label={`${k} of ${n} done`}><i style={{ transform: `scaleX(${k / n})` }} /></div>}
      {c.checklist.map(it => (
        <div key={it.id} className={'cl' + (it.done ? ' done' : '')}>
          <Check on={it.done} label={it.done ? 'Untick step' : 'Tick step'} onToggle={() => set(c.checklist.map(x => (x.id === it.id ? { ...x, done: !x.done } : x)))} />
          <input type="text" value={it.text} aria-label="Step" onChange={e => set(c.checklist.map(x => (x.id === it.id ? { ...x, text: e.target.value } : x)))} />
          <button className="icon" aria-label="Remove step" onClick={() => set(c.checklist.filter(x => x.id !== it.id))}><Icon n="x" s={14} /></button>
        </div>
      ))}
      <form className="cl" onSubmit={e => { e.preventDefault(); if (!v.trim()) return; set([...c.checklist, { id: uid(), text: v.trim(), done: false }]); setV('') }}>
        <span className="cl-plus"><Icon n="plus" s={15} /></span>
        <input type="text" value={v} autoFocus={autoFocus} onChange={e => setV(e.target.value)} placeholder={n ? 'Add a step' : 'First step…'} aria-label="New step" />
      </form>
    </section>
  )
}

export function CardSheet({ id }: { id: string }) {
  const s = useAppState()
  const ui = useUI()
  const c = cardById(s, id)
  const paper = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null), veil = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLTextAreaElement>(null), notes = useRef<HTMLTextAreaElement>(null)
  const origin = useRef<HTMLElement | undefined>(undefined)
  const [open, setOpen] = useState<string | null>(null)
  const [extra, setExtra] = useState<{ steps?: boolean; notes?: boolean; ai?: boolean; decide?: boolean }>({})
  const [hist, setHist] = useState(false), pickFile = useRef<HTMLInputElement>(null), over = useDrop(c?.spaceId ? id : null)
  useAutoGrow(title, c?.title ?? '')
  useAutoGrow(notes, c?.notes ?? '')
  useSync()
  const shared = !!c?.spaceId && !!s.spaces.find(x => x.id === c.spaceId)?.shared
  useEffect(() => { if (shared && c?.spaceId) loadMembers(c.spaceId) }, [shared, c?.spaceId])

  useEffect(() => { touchRecent('card', id) }, [id])
  // On a shared board, the others see you have this card open.
  useEffect(() => { const sy = shared && c?.spaceId ? syncOf(c.spaceId) : undefined; sy?.look(id); return () => sy?.look(null) }, [id, shared, c?.spaceId])

  // Pick up: grow from the card's own spot into the sheet.
  useLayoutEffect(() => {
    const el = paper.current!
    origin.current = originOf(id)
    origin.current?.classList.add('lifted-from')
    if (asSheet()) {
      document.documentElement.classList.add('sheeting')
      veil.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.22,1,.36,1)' })
      if (!reduced()) el.animate([{ transform: 'translateY(100%)' }, { transform: 'none' }], { duration: 480, easing: getComputedStyle(document.documentElement).getPropertyValue('--spring-smooth').trim() || 'cubic-bezier(.22,1,.36,1)' })
      return () => { origin.current?.classList.remove('lifted-from'); document.documentElement.classList.remove('sheeting') }
    }
    veil.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.22,1,.36,1)' })
    const from = origin.current?.getBoundingClientRect()
    if (!from || reduced()) { el.animate([{ opacity: 0, transform: 'translateY(8px) scale(.985)' }, { opacity: 1, transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.23,1,.32,1)' }); return }
    const to = el.getBoundingClientRect(), sx = from.width / to.width, sy = from.height / to.height
    el.animate([
      { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${sx}, ${sy})`, borderRadius: cornerAt(sx, sy), boxShadow: '0 1px 3px rgba(0,0,0,.08)' },
      { transform: 'none', borderRadius: radius('--r-lg') },
    ], { duration: 440, easing: 'cubic-bezier(.2,.9,.22,1)' })
    inner.current?.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 240, delay: 170, easing: 'ease-out', fill: 'backwards' })
    return () => { origin.current?.classList.remove('lifted-from') }
  }, [id])

  // Put down: shrink back into its spot (wherever the card is now), then unmount.
  useEffect(() => {
    if (!ui.cardClosing) return
    const el = paper.current
    const finish = () => { origin.current?.classList.remove('lifted-from'); setUI({ card: null, cardClosing: false }) }
    if (!el) return finish()
    if (asSheet()) {
      document.documentElement.classList.remove('sheeting')
      veil.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'forwards' })
      const a = el.animate([{ transform: getComputedStyle(el).transform === 'none' ? 'none' : getComputedStyle(el).transform }, { transform: 'translateY(100%)' }], { duration: reduced() ? 120 : 300, easing: 'cubic-bezier(.32,.72,0,1)', fill: 'forwards' })
      a.finished.then(finish, finish); return
    }
    const back = originOf(id) ?? origin.current
    if (back !== origin.current) { origin.current?.classList.remove('lifted-from'); back?.classList.add('lifted-from'); origin.current = back }
    const to = back && back.isConnected ? back.getBoundingClientRect() : null
    const at = el.getBoundingClientRect()
    veil.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'forwards' })
    inner.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 110, fill: 'forwards' })
    const anim = !to || reduced() || to.width === 0
      ? el.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(.97)' }], { duration: 160, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'forwards' })
      : el.animate([
          { transform: 'none', borderRadius: radius('--r-lg') },
          { transform: `translate(${to.left - at.left}px, ${to.top - at.top}px) scale(${to.width / at.width}, ${to.height / at.height})`, borderRadius: cornerAt(to.width / at.width, to.height / at.height) },
        ], { duration: 300, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' })
    anim.finished.then(finish, finish)
  }, [ui.cardClosing, id])

  // Pull the sheet down by its top bar: it follows the finger, gives way if pulled up, and closes if the
  // flick was heading down far enough (judged from where it was going, not where the finger let go).
  const pull = (e: React.PointerEvent) => {
    const el = paper.current
    if (!el || !asSheet() || e.button > 0) return
    const y0 = e.clientY, h = el.getBoundingClientRect().height, v = new VelocityTracker()
    let y = 0, dragging = false
    const move = (m: PointerEvent) => {
      const dy = m.clientY - y0
      if (!dragging) { if (Math.abs(dy) < 6) return; dragging = true; el.setPointerCapture?.(m.pointerId); el.classList.add('pulling') }
      y = dy < 0 ? -rubberband(-dy, h) : dy
      v.add(y, m.timeStamp); el.style.transform = `translateY(${y}px)`
      if (veil.current) veil.current.style.opacity = String(Math.max(0, 1 - y / h))
    }
    const up = (u: PointerEvent) => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up)
      if (!dragging) return
      el.classList.remove('pulling')
      const speed = v.velocity(u.timeStamp)
      if (projectedProgress(Math.max(0, y), speed, h) > 0.5) {
        document.documentElement.classList.remove('sheeting')
        animate({ from: y, to: h, velocity: speed, spring: SPRINGS.smooth, onUpdate: n => { el.style.transform = `translateY(${n}px)`; if (veil.current) veil.current.style.opacity = String(Math.max(0, 1 - n / h)) },
          onComplete: () => { origin.current?.classList.remove('lifted-from'); setUI({ card: null, cardClosing: false }) } })
      } else {
        animate({ from: y, to: 0, velocity: speed, spring: SPRINGS.release, onUpdate: n => { el.style.transform = n ? `translateY(${n}px)` : ''; if (veil.current) veil.current.style.opacity = String(Math.max(0, 1 - n / h)) } })
      }
    }
    addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up)
  }

  if (!c) return null
  const space = c.spaceId ? s.spaces.find(x => x.id === c.spaceId) : undefined
  const col = c.columnId ? s.columns.find(x => x.id === c.columnId) : undefined
  const team = space?.mode === 'team'
  const people = shared ? membersOf(c.spaceId!) : []
  const nameOf = (u?: string) => (u ? people.find(m => m.id === u)?.name : undefined)
  const assignee = c.assignee ? people.find(m => m.id === c.assignee) : undefined
  const sprint = c.sprintId ? s.sprints.find(x => x.id === c.sprintId) : undefined
  const events = s.events.filter(e => e.cardId === id).slice(-12).reverse()
  const late = c.due && !c.doneAt && c.due < todayKey()
  const line = (e: LogEvent) => `${nameOf(e.by) ? nameOf(e.by) + ' · ' : ''}${e.kind === 'assign' ? (e.text ? `Assigned to ${nameOf(e.text) ?? 'a member'}` : 'Unassigned') : said[e.kind](e.text)} · ${ago(e.at)}`
  const here = shared ? syncOf(c.spaceId!)?.on(id) ?? [] : []
  const done = () => setOpen(null)
  const P = { open, setOpen }
  const showSteps = c.checklist.length > 0 || extra.steps
  const add: [string, () => void][] = [
    ...(!c.due ? [['Due date', () => setOpen('due')]] as [string, () => void][] : []),
    ...(!c.labels.length ? [['Labels', () => setOpen('labels')]] as [string, () => void][] : []),
    ...(!showSteps ? [['Checklist', () => { setExtra({ ...extra, steps: true }); setOpen(null) }]] as [string, () => void][] : []),
    ...(!c.notes && !extra.notes ? [['Notes', () => { setExtra({ ...extra, notes: true }); setOpen(null); setTimeout(() => notes.current?.focus(), 30) }]] as [string, () => void][] : []),
    ...(!c.start && c.spaceId ? [['Start date', () => setOpen('start')]] as [string, () => void][] : []),
    ...(!c.repeat && !c.doneAt ? [['Repeat', () => setOpen('repeat')]] as [string, () => void][] : []),
    ...(!c.blockedBy?.length && c.spaceId ? [['Waits for', () => setOpen('wait')]] as [string, () => void][] : []),
    ...(!c.goalId && c.spaceId && s.things.some(t => t.type === 'goal' && t.spaceId === c.spaceId) ? [['Goal', () => setOpen('goal')]] as [string, () => void][] : []),
    ...(shared && !c.approval ? [['Needs a yes from', () => setOpen('approve')]] as [string, () => void][] : []),
    ...(shared && space?.key && c.n ? [['Copy its key', () => { void navigator.clipboard.writeText(`${space.key}-${c.n}`).then(() => toast(`Copied ${space.key}-${c.n}`)) }]] as [string, () => void][] : []),
    ...(c.spaceId ? [['Attach a file', () => { setOpen(null); pickFile.current?.click() }]] as [string, () => void][] : []),
    ...(c.spaceId ? [['Decision', () => { setExtra({ ...extra, decide: true }); setOpen(null) }]] as [string, () => void][] : []),
    ...(c.next == null && !c.doneAt ? [['Next line', () => { updateCard(c.id, { next: '' }); setOpen(null); setTimeout(() => document.querySelector<HTMLInputElement>('.lift-next input')?.focus(), 30) }]] as [string, () => void][] : []),
    ...(shared && !c.assignee ? [['Assignee', () => setOpen('assignee')]] as [string, () => void][] : []),
    ...(team && c.points == null ? [['Points', () => setOpen('points')]] as [string, () => void][] : []),
    ...(team && !c.priority ? [['Priority', () => setOpen('priority')]] as [string, () => void][] : []),
    ...(team && !c.sprintId ? [['Sprint', () => setOpen('sprint')]] as [string, () => void][] : []),
  ]

  return (
    <div className="lift" onMouseDown={e => { if (e.target === e.currentTarget) closeCard() }}>
      <div className="lift-veil" ref={veil} />
      <input ref={pickFile} type="file" multiple hidden onChange={e => { void attach(id, [...(e.target.files ?? [])]); e.target.value = '' }} />
      <div className={'lift-paper' + (over ? ' dropping' : '')} ref={paper} role="dialog" aria-modal="true" aria-label={c.title || 'Card'} onMouseDown={e => { if (!(e.target as HTMLElement).closest('.pill-wrap')) setOpen(null) }}>
        <div className="lift-inner" ref={inner}>
          <div className="lift-top" onPointerDown={e => pull(e)}>
            <Pill name="where" {...P} label={<>{space ? <><i className="dot" style={{ background: lab(space.color) }} />{space.name}<span className="sep">›</span>{col?.name}</> : <><Icon n="inbox" s={14} />Inbox</>}</>}>
              <Where c={c} done={done} />
            </Pill>
            <span className="grow" />
            {here.length > 0 && <span className="here-now">{here.map(u => <span key={u.id} className="av mini" style={{ background: lab(u.color) }}>{initials(u.name)}</span>)}{here.length === 1 ? `${here[0].name.split(' ')[0]} is here` : `${here.length} here`}</span>}
            <button className="icon" aria-label="Archive card" title="Archive" onClick={() => { archiveCard(c.id); setUI({ card: null, cardClosing: false }); toast('Archived', undo) }}><Icon n="archive" s={17} /></button>
            <button className="icon" aria-label="Put the card down" title="Close (Esc)" onClick={closeCard}><Icon n="x" s={17} /></button>
          </div>

          <div className="lift-title">
            <Check on={!!c.doneAt} label={c.doneAt ? 'Mark as not done' : 'Mark as done'} onToggle={() => toggleDone(c.id)} />
            <textarea ref={title} rows={1} value={c.title} aria-label="Title" placeholder="Untitled" className={c.doneAt ? 'done' : ''}
              onChange={e => updateCard(c.id, { title: e.target.value })}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); setExtra({ ...extra, notes: true }); setTimeout(() => notes.current?.focus(), 20) } }} />
            {c.lucky && <span className="lucky-star" title="Made at 11:11">★</span>}
          </div>

          <div className="pills">
            {/* One pill per field, empty until set, so picking a value keeps focus in the open popover. */}
            {(c.due || open === 'due') && (
              <Pill name="due" {...P} empty={!c.due} tone={late ? 'var(--clay)' : c.due === todayKey() && !c.doneAt ? 'var(--lake)' : undefined} icon={<Icon n="cal" s={14} />}
                label={c.due ? <>{formatDue(c.due)}{c.time ? ` · ${formatTime(c.time)}` : ''}</> : 'Due date'}><DuePick c={c} done={done} /></Pill>
            )}
            {(c.labels.length > 0 || open === 'labels') && (
              <Pill name="labels" {...P} empty={!c.labels.length} label={!c.labels.length ? 'Labels' : <><span className="ldots">{c.labels.map(l => <i key={l} style={{ background: lab(l) }} />)}</span>{c.labels.length === 1 ? LABEL_NAMES[c.labels[0]] : `${c.labels.length} labels`}</>}>
                <LabelPick c={c} />
              </Pill>
            )}
            {assignee && <Pill name="assignee" {...P} label={<><span className="av mini" style={{ background: lab(assignee.color) }}>{initials(assignee.name)}</span>{assignee.name}</>}><PeoplePick c={c} people={people} done={done} /></Pill>}
            {c.points != null && <Pill name="points" {...P} label={`${c.points} ${c.points === 1 ? 'pt' : 'pts'}`}><PointsPick c={c} done={done} /></Pill>}
            {!!c.priority && <Pill name="priority" {...P} tone={c.priority >= 3 ? 'var(--clay)' : undefined} label={PRIORITY[c.priority]}><PriorityPick c={c} done={done} /></Pill>}
            {sprint && <Pill name="sprint" {...P} label={sprint.name}><SprintPick c={c} done={done} /></Pill>}
            {(c.start || open === 'start') && <Pill name="start" {...P} empty={!c.start} label={c.start ? `Starts ${formatDue(c.start)}` : 'Start date'}><div className="pick"><input type="date" className="input" autoFocus aria-label="Start date" value={c.start ?? ''} max={c.due ?? undefined} onChange={e => updateCard(c.id, { start: e.target.value || null })} /></div></Pill>}
            {(c.goalId || open === 'goal') && c.spaceId && <Pill name="goal" {...P} empty={!c.goalId} icon={<Icon n="plane" s={14} />} label={thingById(s, c.goalId)?.name ?? 'Goal'}><GoalPick c={c} done={done} /></Pill>}
            {(c.repeat || open === 'repeat') && <Pill name="repeat" {...P} empty={!c.repeat} icon={<Icon n="reset" s={14} />} label={c.repeat ? saysRepeat(c.repeat) : 'Repeat'}><RepeatPick c={c} done={done} /></Pill>}
            {(!!c.blockedBy?.length || open === 'wait') && c.spaceId && <Pill name="wait" {...P} empty={!c.blockedBy?.length} tone={isBlocked(s, c) ? 'var(--clay)' : undefined} icon={<Icon n="clock" s={14} />} label={isBlocked(s, c) ? 'Waiting' : c.blockedBy?.length ? 'Ready' : 'Waits for'}><WaitPick c={c} /></Pill>}
            {shared && (c.approval || open === 'approve') && <Pill name="approve" {...P} empty={!c.approval} icon={<Icon n="checks" s={14} />} label={c.approval ? (awaiting(c) ? 'Needs a yes' : 'Agreed') : 'Needs a yes from'}><ApprovePick c={c} /></Pill>}
            {/* Hidden pills: opened from the ＋ menu, they live here so their popover has a place. */}
            {!assignee && open === 'assignee' && <Pill name="assignee" {...P} empty label="Assignee"><PeoplePick c={c} people={people} done={done} /></Pill>}
            {c.points == null && open === 'points' && <Pill name="points" {...P} empty label="Points"><PointsPick c={c} done={done} /></Pill>}
            {!c.priority && open === 'priority' && <Pill name="priority" {...P} empty label="Priority"><PriorityPick c={c} done={done} /></Pill>}
            {!sprint && open === 'sprint' && <Pill name="sprint" {...P} empty label="Sprint"><SprintPick c={c} done={done} /></Pill>}
            <Pill name="add" aria={add.length ? 'More' : undefined} {...P} empty label={<><Icon n="plus" s={14} />{add.length ? '' : 'More'}</>}>
              <div className="pick list">
                {add.map(([l, f]) => <button key={l} onClick={f}>{l}</button>)}
                {!extra.ai && <button onClick={() => { setExtra({ ...extra, ai: true }); setOpen(null) }}><Sparkle />Break into steps</button>}
                {!add.length && extra.ai && <span className="sub" style={{ padding: 8, margin: 0 }}>Everything is on the card.</span>}
              </div>
            </Pill>
          </div>

          <HandSlip c={c} />
          <ApproveSlip c={c} />
          {!c.doneAt && c.next != null && <label className="lift-next"><span>Next, I’ll</span><input value={c.next} maxLength={140} aria-label="Next, I’ll" onChange={e => updateCard(c.id, { next: e.target.value })} onBlur={e => { if (!e.target.value.trim()) updateCard(c.id, { next: null }) }} /></label>}
          {extra.ai && <div className="ai-slot"><Breakdown c={c} auto onDone={() => setExtra(x => ({ ...x, ai: false }))} /></div>}
          <CardFields c={c} />
          <Waits c={c} />
          <CardFiles c={c} />
          <Code c={c} />
          <WrittenIn c={c} />
          {showSteps && <Steps c={c} autoFocus={!!extra.steps && !c.checklist.length} />}
          {(c.notes || extra.notes) && (
            <textarea ref={notes} className="paper-notes" value={c.notes} placeholder="Notes" aria-label="Notes" onChange={e => updateCard(c.id, { notes: e.target.value })} />
          )}

          {c.spaceId && <CardDecisions spaceId={c.spaceId} card={c.id} />}
          {extra.decide && c.spaceId && <Decide spaceId={c.spaceId} card={c.id} done={() => setExtra(x => ({ ...x, decide: false }))} />}
          {shared && <Talk card={id} spaceId={c.spaceId!} />}

          <div className="lift-foot">
            <button className="linkish quiet" aria-expanded={hist} onClick={() => setHist(!hist)}>
              {space?.key && c.n ? `${space.key}-${c.n} · ` : ''}{events[0] ? line(events[0]) : `Created ${ago(c.createdAt)}`}{events.length > 1 ? (hist ? ' · less' : ` · ${events.length - 1} more`) : ''}
            </button>
            {hist && <ul className="hist">{events.slice(1).map(e => <li key={e.id}>{line(e)}</li>)}</ul>}
          </div>
        </div>
      </div>
    </div>
  )
}

/** Names stand out where someone was mentioned. */
function withNames(text: string, people: { name: string }[]): ReactNode[] {
  const names = people.flatMap(p => [p.name, p.name.split(' ')[0]]).filter(Boolean).sort((a, b) => b.length - a.length).map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return names.length ? text.split(new RegExp(`(@(?:${names.join('|')})(?![\\p{L}\\p{N}]))`, 'iu')).map((t, i) => (i % 2 ? <b key={i} className="at">{t}</b> : t)) : [text]
}
/** The conversation about a card, kept on the card. */
function Talk({ card, spaceId }: { card: string; spaceId: string }) {
  const sy = syncOf(spaceId), me = getAuth()?.user
  const [v, setV] = useState(''), box = useRef<HTMLInputElement>(null)
  if (!sy || !me) return null
  // Typing "@an" offers people whose name starts that way.
  const at = /(?:^|\s)@([\p{L}\p{N}' -]{0,30})$/u.exec(v), names = at ? membersOf(spaceId).filter(m => m.id !== me.id && m.name.toLowerCase().startsWith(at[1].toLowerCase()) && m.name.toLowerCase() !== at[1].trim().toLowerCase()).slice(0, 6) : []
  const put = (n: string) => { setV(v.slice(0, v.length - at![1].length) + n + ' '); box.current?.focus() }
  const list = sy.talk(card), canWrite = canSay(spaceId)
  if (!list.length && !canWrite) return null
  return (
    <section className="talk" aria-label="Comments">
      {list.map((m, i) => {
        const same = list[i - 1]?.by === m.by && m.at - list[i - 1].at < 5 * 60_000
        return (
          <div key={m.id} className={'talk-m' + (same ? ' same' : '')}>
            {same ? <span /> : <span className="av" style={{ background: lab(m.color), width: 24, height: 24, fontSize: 9.5 }}>{initials(m.name)}</span>}
            <div>{!same && <b>{m.name}<small>{ago(m.at)}</small></b>}<p>{withNames(m.text, membersOf(spaceId))}{m.edited && <small> · edited</small>}</p></div>
            {m.by === me.id && <button className="icon" aria-label="Delete comment" onClick={() => { sy.removeComment(m.id); toast('Comment deleted', () => sy.comment(card, m.text)) }}><Icon n="x" s={13} /></button>}
          </div>
        )
      })}
      {canWrite && (
        <form className="talk-m" onSubmit={e => { e.preventDefault(); sy.comment(card, v); setV('') }}>
          <span className="av" style={{ background: lab(me.color), width: 24, height: 24, fontSize: 9.5 }}>{initials(me.name)}</span>
          <input ref={box} value={v} onChange={e => setV(e.target.value)} placeholder="Comment, or @ someone" aria-label="Write a comment" autoComplete="off" onKeyDown={e => { if (names.length && (e.key === 'Tab' || e.key === 'Enter')) { e.preventDefault(); put(names[0].name) } }} />
          {names.length > 0 && <div className="pop ment"><div className="pick list">{names.map((n, i) => <button type="button" key={n.id} className={i ? '' : 'on'} onMouseDown={e => { e.preventDefault(); put(n.name) }}><span className="av mini" style={{ background: lab(n.color) }}>{initials(n.name)}</span>{n.name}</button>)}</div></div>}
        </form>
      )}
    </section>
  )
}

function LabelPick({ c }: { c: Card }) {
  return (
    <div className="pick list">
      {LABEL_NAMES.map((n, i) => {
        const on = c.labels.includes(i)
        return <button key={n} className={on ? 'on' : ''} aria-pressed={on} onClick={() => updateCard(c.id, { labels: on ? c.labels.filter(x => x !== i) : [...c.labels, i].sort() })}><i className="dot round" style={{ background: lab(i) }} />{n}{on && <span className="chev">✓</span>}</button>
      })}
    </div>
  )
}
function PointsPick({ c, done }: { c: Card; done: () => void }) {
  return <div className="pick"><div className="seg">{POINTS.map(p => <button key={p} className={c.points === p ? 'on' : ''} onClick={() => { updateCard(c.id, { points: p }); done() }}>{p}</button>)}</div>{c.points != null && <button className="clear" onClick={() => { updateCard(c.id, { points: null }); done() }}>Remove points</button>}</div>
}
function PriorityPick({ c, done }: { c: Card; done: () => void }) {
  return <div className="pick list">{PRIORITY.map((p, i) => <button key={p} className={(c.priority ?? 0) === i ? 'on' : ''} style={i >= 3 ? { color: 'var(--clay)' } : undefined} onClick={() => { updateCard(c.id, { priority: i }); done() }}>{p}</button>)}</div>
}
function SprintPick({ c, done }: { c: Card; done: () => void }) {
  const s = useAppState()
  return <div className="pick list"><button className={!c.sprintId ? 'on' : ''} onClick={() => { updateCard(c.id, { sprintId: null }); done() }}>Backlog</button>{sprintsOf(s, c.spaceId!).filter(x => x.status !== 'closed').map(x => <button key={x.id} className={c.sprintId === x.id ? 'on' : ''} onClick={() => { updateCard(c.id, { sprintId: x.id }); done() }}>{x.name}{x.status === 'active' ? <span className="chev">now</span> : null}</button>)}</div>
}
function PeoplePick({ c, people, done }: { c: Card; people: { id: string; name: string; color: number }[]; done: () => void }) {
  const [to, setTo] = useState<{ id: string; name: string; color: number } | null>(null), [q, setQ] = useState(''), me = getAuth()?.user.id
  if (to) return <GivePick c={c} to={to} done={done} />
  const shown = people.filter(m => m.name.toLowerCase().includes(q.toLowerCase())).slice(0, 12)
  return <div className="pick list">
    {people.length > 8 && <input className="input" autoFocus placeholder="Find someone" aria-label="Find someone" value={q} onChange={e => setQ(e.target.value)} />}
    {c.assignee && <button onClick={() => { updateCard(c.id, { assignee: null }); done() }}>Nobody</button>}
    {shown.map(m => <button key={m.id} className={c.assignee === m.id ? 'on' : ''} onClick={() => { if (m.id === me || c.assignee === m.id) { updateCard(c.id, { assignee: m.id }); done() } else setTo(m) }}><span className="av mini" style={{ background: lab(m.color) }}>{initials(m.name)}</span>{m.name}{m.id === me && ' (you)'}</button>)}
  </div>
}
