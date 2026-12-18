import { memo } from 'react'
import type { Card, Space } from '../lib/types'
import { daysBetween, formatDue, formatTime, todayKey } from '../lib/dates'
import { toggleDone, undo, getState, cardsIn, colsOf, archiveCard } from '../lib/store'
import { swipeRow } from './swipe'
import { isExample } from '../lib/examples'
import { Check, Icon, lab } from './bits'
import { setUI, toast } from './ui'
import { membersOf, syncOf, useSync } from '../lib/sync'
import { initials } from '../rooms/me'
import { saysRepeat } from '../lib/repeat'
import { isBlocked } from './look'
import { awaiting } from './Approve'
import { onSheet, sheetOn, TraceMark } from './trace'

export function Due({ c }: { c: Card }) {
  if (!c.due) return null
  const diff = daysBetween(todayKey(), c.due)
  const cls = c.doneAt ? '' : diff < 0 ? 'late' : diff === 0 ? 'soon' : ''
  return <span className={cls}><Icon n="cal" s={13} /> {formatDue(c.due)}{c.time ? ` · ${formatTime(c.time)}` : ''}</span>
}

function Meta({ c, space }: { c: Card; space?: Space }) {
  const wait = isBlocked(getState(), c), n = c.checklist.length, k = c.checklist.filter(x => x.done).length
  if (!c.due && !c.labels.length && !n && !c.notes && !space && !c.points && !c.priority && !c.assignee && !c.repeat && !c.files?.length && !wait && !c.approval) return null
  return (
    <div className="meta">
      {space && <span className="tagsp"><i className="dot" style={{ background: lab(space.color) }} />{space.name}</span>}
      {(c.priority ?? 0) >= 3 && <span className="prio">{c.priority === 4 ? 'Urgent' : 'High'}</span>}
      {c.approval && awaiting(c) && <span className="waits yes" title="Someone has to say yes">Needs a yes</span>}
      {wait && <span className="waits" title="Waiting on something that isn’t finished">Waiting</span>}
      <Due c={c} />{c.repeat && <span title={saysRepeat(c.repeat)}><Icon n="reset" s={12} /></span>}
      {c.files && c.files.length > 0 && <span className="num" title={`${c.files.length} attached`}><Icon n="clip" s={13} />{c.files.length}</span>}
      {n > 0 && <span className="num steps"><span className="mbar"><i style={{ transform: `scaleX(${k / n})` }} /></span>{k}/{n}</span>}
      {c.notes && <Icon n="note" s={13} />}
      {c.points != null && c.points > 0 && <span className="pts num">{c.points}<small>pt</small></span>}
      {c.assignee && (() => { const m = c.spaceId ? membersOf(c.spaceId).find(x => x.id === c.assignee) : undefined; return m ? <span className="av mini" title={`Assigned to ${m.name}`} style={{ background: lab(m.color) }}>{initials(m.name)}</span> : null })()}
      {c.labels.length > 0 && <span className="ldots">{c.labels.map(l => <i key={l} style={{ background: lab(l) }} />)}</span>}
    </div>
  )
}

/** Tick a card, with Undo, and a small celebration at inbox zero. */
export function finish(c: Card) {
  const wasDone = !!c.doneAt
  if (sheetOn(c.spaceId)) { const cols = colsOf(getState(), c.spaceId!); onSheet(c.id, { columnId: (wasDone ? cols.find(x => !x.done) : cols.find(x => x.done))?.id }); return }
  toggleDone(c.id)
  if (wasDone) return
  if (awaiting(c)) { toast(`Done, though ${c.approval!.ask.length - c.approval!.ok.length === 1 ? 'someone hasn’t' : 'not everyone has'} said yes yet`, undo); return }
  const inboxLeft = !c.spaceId && cardsIn(getState(), null).some(x => !x.doneAt)
  toast(!c.spaceId && !inboxLeft ? 'Inbox zero. Paper plane away ✈' : 'Done', undo)
}

/** On a shared board: who has this card open, and how many comments it has. */
function CardLive({ c }: { c: Card }) {
  useSync()
  const sy = c.spaceId ? syncOf(c.spaceId) : undefined
  if (!sy) return null
  const who = sy.on(c.id), n = sy.talk(c.id).length
  return (
    <>
      {n > 0 && <span className="card-talk num" title={`${n} ${n === 1 ? 'comment' : 'comments'}`}><Icon n="chat" s={13} />{n}</span>}
      {who.length > 0 && <span className="card-who" style={{ '--c': lab(who[0].color) } as React.CSSProperties}>{who.slice(0, 3).map(u => <span key={u.id} className="av mini" title={`${u.name} has this open`} style={{ background: lab(u.color) }}>{initials(u.name)}</span>)}</span>}
    </>
  )
}

export const CardFace = memo(function CardFace({ c, lift, ghost, i = 0 }: { c: Card; lift?: boolean; ghost?: boolean; i?: number }) {
  return (
    <div data-card-id={lift ? undefined : c.id} data-example={isExample(c.id) || undefined} className={'card' + (c.doneAt ? ' done' : '') + (lift ? ' lifting' : '') + (ghost ? ' ghost' : '') + (!c.doneAt && Date.now() - c.updatedAt > 5 * 86400_000 ? ' aged' : '')} style={{ '--i': i } as React.CSSProperties}>
      <Check on={!!c.doneAt} onToggle={() => finish(c)} label={c.doneAt ? 'Mark as not done' : 'Mark as done'} />
      <div className="t">{c.title || 'Untitled'}</div>
      {isExample(c.id) && <span className="ex-tag">Example</span>}
      <Meta c={c} />
      {!lift && c.spaceId && <CardLive c={c} />}
      {!lift && <TraceMark c={c} />}
      {c.lucky && <span className="lucky" title="Made at 11:11">★</span>}
    </div>
  )
})

export function CardRow({ c, space }: { c: Card; space?: Space }) {
  return (
    <div className="swipe" data-right={c.doneAt ? 'Not done' : 'Done'}>
    <div data-card-id={c.id} data-example={isExample(c.id) || undefined} className={'row' + (c.doneAt ? ' done' : '')} role="group" aria-roledescription="card" tabIndex={0}
      onPointerDown={e => swipeRow(e, { right: () => finish(c), left: () => { archiveCard(c.id); toast('Put in the drawer', undo) } })}
      onClick={() => setUI({ card: c.id })}
      onKeyDown={e => { if (e.key === 'Enter') setUI({ card: c.id }) }}>
      <Check on={!!c.doneAt} onToggle={() => finish(c)} label={c.doneAt ? 'Mark as not done' : 'Mark as done'} />
      <div className="body">
        <div className="t">{c.title || 'Untitled'}{c.lucky && <span style={{ color: 'var(--butter)' }}> ★</span>}</div>
        <Meta c={c} space={space} />
      </div>
    </div>
    </div>
  )
}
