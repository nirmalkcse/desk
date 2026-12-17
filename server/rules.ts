/* Runs the "when this, do that" rules of shared spaces. What a rule did never sets off another, so they can't chase each other round. */
import crypto from 'node:crypto'
import { app, type User } from './api'
import { roleIn } from './access'
import { after, change } from './hub'
import { log } from './http'
import { notice } from './notices'
import { around, patchOf, rows } from './v1'
import { onChange, onFree, onTime } from '../src/lib/recipes'
import type { Card, Thing } from '../src/lib/types'

const DESK: User = { id: '', name: 'Desk', email: '', color: 5 }, today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const rulesIn = async (space: string) => (await app.db.all<{ data: string }>(`SELECT data FROM space_rows WHERE space_id = ? AND kind = 'things' AND gone = 0 AND data LIKE '%"type":"rule"%'`, space)).map(r => JSON.parse(r.data) as Thing).filter(t => t.type === 'rule' && t.data.on && !t.archivedAt)

/** Do what the rules said, and tell whoever was given something. */
async function act(space: string, by: User | null, todo: [Card, Partial<Card>][]) {
  if (!todo.length) return
  const x = await around(space), changes: object[] = [], events: object[] = [], now = Date.now(), say = (kind: string, cardId: string, text = '') => events.push({ id: crypto.randomUUID(), at: now, kind, cardId, text })
  for (const [c, want] of todo) {
    const set: Record<string, unknown> = { ...want, updatedAt: now }, col = want.columnId && x.cols.find(y => y.id === want.columnId); if (want.columnId && !col) continue // the column's gone, so the rule rests
    if (col) { Object.assign(set, patchOf({ column: col.id }, x.cols as never, c)); say('move', c.id, col.name); if (col.done && !c.doneAt) say('done', c.id) }
    const person = want.assignee ?? want.approval?.ask.at(-1); if (person && !await roleIn(space, person)) continue
    if (want.assignee) say('assign', c.id, want.assignee); if (want.due) say('due', c.id, want.due); if (want.archivedAt) say('archive', c.id)
    changes.push({ k: 'cards', id: c.id, set })
    if (want.assignee) await notice(want.assignee, 'assigned', { by: by ?? DESK, space, card: c.id, text: c.title }); if (want.approval) await notice(want.approval.ask.at(-1)!, 'asked', { by: by ?? DESK, space, card: c.id, text: c.title })
  }
  if (changes.length) await change(space, null, `rule-${crypto.randomUUID()}`, changes, events)
}
after.push((space, by, changes, _e, op) => {
  if (op.startsWith('rule-') || !changes.some(c => c.k === 'cards' && c.now)) return
  void (async () => {
    const rules = await rulesIn(space); if (!rules.length) return
    const todo: [Card, Partial<Card>][] = []
    for (const c of changes) {
      if (c.k !== 'cards' || !c.now) continue
      const now = c.now as unknown as Card, was = c.was as unknown as Card | null
      for (const t of rules) { const s = onChange(t, { was, now, today: today(), by: by?.id ?? '', asked: op.startsWith('form-') }); if (s) todo.push([now, s]) }
      if (now.doneAt && !was?.doneAt && rules.some(t => t.data.recipe === 'free-move')) { const all = await rows(space, 'cards') as unknown as Card[], at = new Map(all.map(x => [x.id, x])); for (const t of rules) for (const [id, s] of onFree(t, now.id, all)) todo.push([at.get(id)!, s]) }
    }
    await act(space, by, todo)
  })().catch(e => log('rules', (e as Error).message))
})
/** The ones about time passing: once an hour, on one server. */
export async function hourly(now = Date.now()) {
  await app.db.run("INSERT INTO desk_meta (key, value) VALUES ('rules', '0') ON CONFLICT (key) DO NOTHING"); const last = (await app.db.get<{ value: string }>("SELECT value FROM desk_meta WHERE key = 'rules'"))!.value
  if (now - Number(last) < 55 * 60_000 || !await app.db.run("UPDATE desk_meta SET value = ? WHERE key = 'rules' AND value = ?", String(now), last)) return
  for (const { space_id: space } of await app.db.all(`SELECT DISTINCT space_id FROM space_rows WHERE kind = 'things' AND gone = 0 AND data LIKE '%"type":"rule"%'`)) {
    const rules = (await rulesIn(space)).filter(t => ['late-urgent', 'done-drawer'].includes(t.data.recipe)); if (!rules.length) continue
    const all = await rows(space, 'cards') as unknown as Card[], at = new Map(all.map(c => [c.id, c])); await act(space, null, rules.flatMap(t => onTime(t, all, today(), now)).slice(0, 1000).map(([id, s]) => [at.get(id)!, s]))
  }
}
export function startRules() { const go = () => void hourly().catch(e => log('rules', (e as Error).message)); setTimeout(go, 30_000).unref(); setInterval(go, 10 * 60_000).unref() }
