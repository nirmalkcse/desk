import type { Card, State } from './types'
import { apiUrl } from './server'
import { getAuth } from './auth'
import { addDays, formatDue, keyOf, todayKey } from './dates'

export type AiCode = 'ai-off' | 'sign-in' | 'declined' | 'too-large' | 'busy' | 'failed' | 'offline'
export class AiFail extends Error { constructor(public code: AiCode) { super(code) } }

export const AI_MESSAGE: Record<AiCode, string> = {
  'ai-off': 'AI isn’t set up on this server',
  'sign-in': 'Sign in to use AI',
  declined: 'It declined. Try rephrasing.',
  'too-large': 'Too long. Try something shorter.',
  busy: 'Busy. Try again soon.',
  failed: 'Something went wrong',
  offline: 'Server unreachable',
}

export async function ai<T>(task: 'breakdown' | 'recap' | 'standup' | 'weekly' | 'ask' | 'plan', input: unknown): Promise<T> {
  let r: Response
  try {
    r = await fetch(apiUrl('api/ai'), { method: 'POST', headers: { 'content-type': 'application/json', ...(getAuth() ? { authorization: `Bearer ${getAuth()!.token}` } : {}) }, body: JSON.stringify({ task, input }) })
  } catch { throw new AiFail('offline') }
  const body = await r.json().catch(() => null) as { result?: T; error?: AiCode } | null
  if (!r.ok || !body) throw new AiFail(body?.error ?? (r.status === 404 || !body ? 'offline' : 'failed'))
  return body.result as T
}

let who: 'own' | 'claude' | false | null = null
/** Whose model answers here: one on this server's own machine, or Claude. Said wherever AI is offered. */
export async function aiWho() { who ??= await fetch(apiUrl('api/can')).then(r => r.json(), () => null).then((c: { ai?: 'own' | 'claude' | false } | null) => c?.ai ?? false); return who }
export const aiName = () => (who === 'own' ? 'this server’s own model' : 'Claude')

// ---------- what each feature sends (only the minimum it needs) ----------

const spaceName = (s: State, c: Card) => (c.spaceId ? s.spaces.find(x => x.id === c.spaceId)?.name ?? '' : 'Inbox')
const colName = (s: State, c: Card) => (c.columnId ? s.columns.find(x => x.id === c.columnId)?.name ?? '' : '')
const live = (s: State) => s.cards.filter(c => !c.archivedAt)

export function standupInput(s: State, now = Date.now()) {
  const since = now - 36 * 3600_000
  const title = (id: string | null) => s.cards.find(c => c.id === id)?.title ?? ''
  const recent = s.events.filter(e => e.at >= since && e.cardId && ['done', 'move', 'create'].includes(e.kind))
    .map(e => `${e.kind === 'done' ? 'Finished' : e.kind === 'move' ? `Moved to ${e.text}` : 'Added'}: ${title(e.cardId)}`)
  const today = todayKey()
  const open = live(s).filter(c => !c.doneAt)
  const doing = open.filter(c => c.columnId && s.columns.find(x => x.id === c.columnId)?.order !== 0).map(c => `${c.title} (${spaceName(s, c)}, ${colName(s, c)})`)
  const due = open.filter(c => c.due && c.due <= addDays(today, 1)).map(c => `${c.title} (due ${formatDue(c.due!)})`)
  return `Recent activity:\n${recent.join('\n') || 'None'}\n\nIn progress:\n${doing.join('\n') || 'None'}\n\nDue soon or overdue:\n${due.join('\n') || 'None'}`
}

export function weeklyInput(s: State) {
  const today = todayKey(), start = addDays(today, -6)
  const done = live(s).filter(c => c.doneAt && keyOf(new Date(c.doneAt)) >= start).map(c => `${keyOf(new Date(c.doneAt!))}: ${c.title} (${spaceName(s, c)})`)
  const focus = s.events.filter(e => e.kind === 'focus' && keyOf(new Date(e.at)) >= start).reduce((n, e) => n + (Number(e.text) || 0), 0)
  const open = live(s).filter(c => !c.doneAt)
  const late = open.filter(c => c.due && c.due < today).map(c => `${c.title} (was due ${formatDue(c.due!)})`)
  const next = open.filter(c => c.due && c.due >= today && c.due <= addDays(today, 10)).map(c => `${c.title} (due ${formatDue(c.due!)})`)
  const rest = open.filter(c => !c.due).slice(0, 30).map(c => `${c.title} (${spaceName(s, c)})`)
  return `Finished this week:\n${done.join('\n') || 'Nothing logged'}\n\nFocus time this week: ${focus} minutes\n\nOverdue:\n${late.join('\n') || 'None'}\n\nDue in the next 10 days:\n${next.join('\n') || 'None'}\n\nOther open cards:\n${rest.join('\n') || 'None'}`
}

/** A board, for a plan: what's open, and nothing else. */
export function planInput(s: State, space: string, want: string) {
  const cols = s.columns.filter(c => c.spaceId === space).sort((a, b) => a.order - b.order), open = live(s).filter(c => c.spaceId === space && !c.doneAt).sort((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9')).slice(0, 200)
  return `What I want: ${want}\n\nColumns: ${JSON.stringify(cols.map(c => c.name))}\n\nOpen cards (JSON):\n${JSON.stringify(open.map(c => ({ id: c.id, title: c.title, column: colName(s, c), due: c.due, priority: ['none', 'low', 'medium', 'high', 'urgent'][c.priority ?? 0], ...(c.points ? { points: c.points } : {}), ...(c.blockedBy?.length ? { waitsFor: c.blockedBy } : {}) })))}`
}

export const ASK_LIMIT = 400
export function askInput(s: State, question: string) {
  const cards = live(s).sort((a, b) => b.updatedAt - a.updatedAt)
  const sent = cards.slice(0, ASK_LIMIT).map(c => ({
    id: c.id, title: c.title, notes: c.notes.slice(0, 400), space: spaceName(s, c), column: colName(s, c),
    due: c.due, done: !!c.doneAt, checklist: c.checklist.map(x => `${x.done ? '[x]' : '[ ]'} ${x.text}`),
  }))
  return { input: `Question: ${question}\n\nCards (JSON):\n${JSON.stringify(sent)}`, total: cards.length, sent: sent.length }
}
