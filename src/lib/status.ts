/*
 * Status that writes itself. For a goal, or a whole space: how far along it is, what moved, what's in
 * the way, and when it'll likely be done, all worked out from the work itself. Every sentence can show
 * the cards behind it. Nothing about anyone's speed or hours: this is about the work, not the people.
 */
import { addDays, daysBetween, formatDue, keyOf, todayKey } from './dates'
import type { Card, LogEvent } from './types'

export type Health = 'done' | 'steady' | 'watch' | 'risk' | 'quiet'
export interface Line { text: string; cards: string[]; tone?: 'good' | 'bad' }
export interface Report { health: Health; done: number; total: number; /** Likely finish, earliest and latest, from the last six weeks. */ finish: [string, string] | null; lines: Line[] }

const n = (k: number, one: string, many = one + 's') => `${k} ${k === 1 ? one : many}`
export function report(cards: Card[], events: LogEvent[], due: string | null, opts: { today?: string; days?: number; blocked?: (c: Card) => boolean } = {}): Report {
  const today = opts.today ?? todayKey(), days = opts.days ?? 7, since = addDays(today, -days), live = cards.filter(c => !c.archivedAt), open = live.filter(c => !c.doneAt), done = live.length - open.length, day = (t: number) => keyOf(new Date(t)), ids = new Set(live.map(c => c.id))
  const finished = live.filter(c => c.doneAt && day(c.doneAt) > since), late = open.filter(c => c.due && c.due < today), stuck = opts.blocked ? open.filter(opts.blocked) : [], added = live.filter(c => day(c.createdAt) > since && !finished.includes(c))
  const slipped = new Set(events.filter(e => e.kind === 'due' && e.cardId && ids.has(e.cardId) && day(e.at) > since && e.text).map(e => e.cardId!)), moved = [...slipped].filter(id => open.some(c => c.id === id))
  const lines: Line[] = [], names = (l: Card[], k = 2) => l.slice(0, k).map(c => `“${c.title}”`).join(' and ') + (l.length > k ? ` and ${l.length - k} more` : '')
  if (finished.length) lines.push({ text: `${n(finished.length, 'thing')} finished: ${names(finished)}.`, cards: finished.map(c => c.id), tone: 'good' })
  if (stuck.length) lines.push({ text: `${n(stuck.length, 'thing')} waiting on something else: ${names(stuck)}.`, cards: stuck.map(c => c.id), tone: 'bad' })
  if (late.length) lines.push({ text: `${n(late.length, 'thing')} past ${late.length === 1 ? 'its' : 'their'} date: ${names(late)}.`, cards: late.map(c => c.id), tone: 'bad' })
  if (moved.length) lines.push({ text: `${n(moved.length, 'date')} changed.`, cards: moved })
  if (added.length) lines.push({ text: `${n(added.length, 'new thing')} added.`, cards: added.map(c => c.id) })
  // Likely finish: draw six weeks of real finishing days at random, many times. Honest only with some history.
  let finish: Report['finish'] = null
  const past = Array.from({ length: 42 }, (_, i) => addDays(today, -i - 1)), per = past.map(d => live.filter(c => c.doneAt && day(c.doneAt) === d).length), total = per.reduce((a, b) => a + b, 0)
  if (open.length && total >= 5) {
    let seed = 7; const ends: number[] = []
    for (let r = 0; r < 400; r++) { let left = open.length, d = 0; while (left > 0 && d < 730) { seed = (seed * 16807) % 2147483647; left -= per[seed % per.length]; d++ } ends.push(d) }
    ends.sort((a, b) => a - b); finish = [addDays(today, ends[40]), addDays(today, ends[340])]
    if (ends[200] >= 729) finish = null
  }
  if (finish && due) lines.push(finish[1] <= due ? { text: `At this pace it’s done before ${formatDue(due)}.`, cards: [], tone: 'good' } : finish[0] > due ? { text: `At this pace it finishes around ${formatDue(finish[0])} or later, after ${formatDue(due)}.`, cards: [], tone: 'bad' } : { text: `It could go either way for ${formatDue(due)}.`, cards: [] })
  else if (finish) lines.push({ text: `At this pace, done between ${formatDue(finish[0])} and ${formatDue(finish[1])}.`, cards: [] })
  const over = !!due && due < today && open.length > 0
  const health: Health = live.length && !open.length ? 'done' : over || (due && finish && finish[0] > due) || (late.length >= 3 && late.length > open.length / 4) ? 'risk' : stuck.length || late.length || (due && finish && finish[1] > due) || (due && !finish && daysBetween(today, due) < open.length) ? 'watch' : !finished.length && !added.length ? 'quiet' : 'steady'
  if (!lines.length) lines.push({ text: open.length ? 'Nothing has changed this week.' : live.length ? 'All finished.' : 'Nothing in it yet.', cards: [] })
  return { health, done, total: live.length, finish, lines }
}
export const HEALTH: Record<Health, string> = { done: 'Finished', steady: 'On track', watch: 'Worth a look', risk: 'Needs help', quiet: 'Quiet' }
