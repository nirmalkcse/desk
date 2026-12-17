/*
 * Decisions that know when to reopen. "We settled this, unless the launch slips." The "unless" is
 * watched quietly; if it happens, the decision comes back to the table once, with why. Pure.
 */
import { formatDue, todayKey } from './dates'
import { cardById } from './find'
import type { ID, State, Thing } from './types'

export type Unless = { kind: 'date-moves'; card: ID; was: string | null } | { kind: 'card-late'; card: ID } | { kind: 'goal-late'; goal: ID } | { kind: 'review'; on: string } | { kind: 'words'; text: string }
/** Why this should be looked at again, or null if it still stands. `key` is remembered once someone says it still holds. */
export function tripped(s: State, d: Thing, today = todayKey()): { key: string; why: string } | null {
  const u = d.data.unless as Unless | null | undefined; if (!u || d.archivedAt) return null
  let r: { key: string; why: string } | null = null
  if (u.kind === 'date-moves') { const c = cardById(s, u.card); if (c && c.due !== u.was) r = { key: `moved:${c.due}`, why: `“${c.title}” moved from ${u.was ? formatDue(u.was) : 'no date'} to ${c.due ? formatDue(c.due) : 'no date'}` } }
  else if (u.kind === 'card-late') { const c = cardById(s, u.card); if (c && !c.doneAt && c.due && c.due < today) r = { key: `late:${c.due}`, why: `“${c.title}” is past its date` } }
  else if (u.kind === 'goal-late') { const g = s.things.find(t => t.id === u.goal); if (g?.data.due && g.data.due < today && s.cards.some(c => c.goalId === g.id && !c.doneAt && !c.archivedAt)) r = { key: `goal:${g.data.due}`, why: `“${g.name}” didn’t make ${formatDue(g.data.due)}` } }
  else if (u.kind === 'review' && u.on <= today) r = { key: `review:${u.on}`, why: `You said you’d look at it again on ${formatDue(u.on)}` }
  return r && d.data.held !== r.key ? r : null
}
export function saysUnless(s: State, u: Unless | null | undefined): string {
  if (!u) return ''
  const card = 'card' in u ? cardById(s, u.card)?.title ?? 'a card that’s gone' : ''
  return u.kind === 'date-moves' ? `unless “${card}” moves` : u.kind === 'card-late' ? `unless “${card}” runs late` : u.kind === 'goal-late' ? `unless “${s.things.find(t => t.id === u.goal)?.name ?? 'the goal'}” slips` : u.kind === 'review' ? `until ${formatDue(u.on)}` : `unless ${u.text}`
}
