import type { Card, State } from './types'
import { colsOf, cardsIn, liveSpaces, type ImportedCard } from './store'
import { keyOf, todayKey } from './dates'
import { ics } from './ics'

const LABELS = ['Oxblood', 'Cognac', 'Brass', 'Olive', 'Pine', 'Slate', 'Ink', 'Plum']
const PRIORITY = ['', 'Low', 'Medium', 'High', 'Urgent']

// ---------- export ----------

export function backupJSON(s: State) {
  const { v, spaces, columns, cards, events, sprints, things } = s
  return JSON.stringify({ app: 'desk', v, exportedAt: new Date().toISOString(), spaces, columns, cards, events, sprints, things }, null, 1)
}

const csvCell = (v: unknown) => { const t = v == null ? '' : String(v); return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t }
export function toCSV(s: State) {
  const rows = [['Space', 'Column', 'Title', 'Due', 'Time', 'Done', 'Labels', 'Points', 'Priority', 'Notes']]
  for (const sp of liveSpaces(s)) for (const col of colsOf(s, sp.id)) for (const c of cardsIn(s, col.id))
    rows.push([sp.name, col.name, c.title, c.due ?? '', c.time ?? '', c.doneAt ? 'yes' : '', c.labels.map(l => LABELS[l]).join('; '), String(c.points ?? ''), PRIORITY[c.priority ?? 0], c.notes])
  for (const c of cardsIn(s, null)) rows.push(['Inbox', '', c.title, c.due ?? '', c.time ?? '', c.doneAt ? 'yes' : '', c.labels.map(l => LABELS[l]).join('; '), '', '', c.notes])
  return rows.map(r => r.map(csvCell).join(',')).join('\r\n')
}

export function toMarkdown(s: State) {
  const line = (c: Card) => `- [${c.doneAt ? 'x' : ' '}] ${c.title}${c.due ? ` (due ${c.due}${c.time ? ' ' + c.time : ''})` : ''}`
  const out = [`# Desk export, ${todayKey()}`, '']
  const inbox = cardsIn(s, null)
  if (inbox.length) out.push('## Inbox', '', ...inbox.map(line), '')
  for (const sp of liveSpaces(s)) {
    out.push(`## ${sp.name}`, '')
    for (const col of colsOf(s, sp.id)) {
      const list = cardsIn(s, col.id)
      if (list.length) out.push(`### ${col.name}`, '', ...list.map(line), '')
    }
  }
  return out.join('\n')
}

export const toICS = (s: State) => ics('Desk', s.cards.filter(c => c.due && !c.archivedAt).map(c => ({ id: c.id, title: (c.doneAt ? '✓ ' : '') + c.title, notes: c.notes, day: c.due!, time: c.time, from: c.start })))

// ---------- import ----------

export function parseCSV(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', q = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') q = false
      else cell += ch
    } else if (ch === '"') q = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = '' }
    else cell += ch
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows.filter(r => r.some(c => c.trim()))
}

export const dateKey = (v: string): string | null => {
  const t = v.trim()
  if (!t) return null
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10)
  const d = new Date(t)
  return isNaN(d.getTime()) ? null : keyOf(d)
}

export interface Plan { name: string; columns: string[]; doneIndex: number; cards: ImportedCard[]; goals?: { name: string; why: string; due: string | null }[]; /** Names of fields to keep with each card. */ fields?: string[] }

/** Map any CSV with a title-like column into a space. Status/list columns become board columns. */
export function planFromCSV(text: string, name: string): Plan {
  const [head, ...rows] = parseCSV(text)
  if (!head) throw new Error('The file is empty.')
  const find = (...names: string[]) => head.findIndex(h => names.includes(h.trim().toLowerCase()))
  const ti = Math.max(0, find('title', 'name', 'task', 'card', 'summary', 'card name'))
  const si = find('status', 'list', 'column', 'stage', 'state', 'list name')
  const di = find('due', 'due date', 'deadline', 'date')
  const ni = find('notes', 'description', 'desc', 'details')
  const dn = find('done', 'completed', 'complete')
  const statuses = si >= 0 ? [...new Set(rows.map(r => (r[si] ?? '').trim()).filter(Boolean))] : []
  let cols = statuses.length ? statuses : ['To do', 'Doing']
  let doneIndex = cols.findIndex(c => /^(done|complete|completed|finished|closed)$/i.test(c))
  if (doneIndex < 0) { cols = [...cols, 'Done']; doneIndex = cols.length - 1 }
  const cards = rows.filter(r => (r[ti] ?? '').trim()).map(r => {
    const done = dn >= 0 && /^(y|yes|true|1|x|done)$/i.test((r[dn] ?? '').trim())
    const col = done ? doneIndex : si >= 0 && r[si]?.trim() ? cols.indexOf(r[si].trim()) : 0
    return { title: r[ti].trim(), notes: ni >= 0 ? r[ni] ?? '' : '', due: di >= 0 ? dateKey(r[di] ?? '') : null, column: Math.max(0, col) }
  })
  return { name, columns: cols, doneIndex, cards }
}

const TRELLO_COLORS: Record<string, number> = { red: 0, orange: 1, yellow: 2, green: 3, sky: 4, lime: 3, blue: 5, purple: 6, pink: 7 }

/** Trello board export (Board menu → Print, export and share → Export as JSON). */
export function planFromTrello(j: any): Plan {
  if (!j || !Array.isArray(j.lists) || !Array.isArray(j.cards)) throw new Error('This doesn’t look like a Trello board export.')
  const lists = j.lists.filter((l: any) => !l.closed).sort((a: any, b: any) => a.pos - b.pos)
  let cols = lists.map((l: any) => String(l.name))
  let doneIndex = cols.findIndex((c: string) => /^(done|complete|completed|finished)$/i.test(c))
  if (doneIndex < 0) { cols = [...cols, 'Done']; doneIndex = cols.length - 1 }
  const labelOf = new Map<string, number>((j.labels ?? []).map((l: any) => [l.id, TRELLO_COLORS[String(l.color).replace(/_.*$/, '')] ?? 5]))
  const checklists = new Map<string, { text: string; done: boolean }[]>()
  for (const cl of j.checklists ?? []) checklists.set(cl.idCard, [...(checklists.get(cl.idCard) ?? []), ...(cl.checkItems ?? []).map((x: any) => ({ text: String(x.name), done: x.state === 'complete' }))])
  const who = new Map<string, string>((j.members ?? []).map((m: any) => [m.id, String(m.fullName ?? m.username)])), talk = new Map<string, string[]>(), custom = new Map<string, { name: string; options: Map<string, string> }>((j.customFields ?? []).map((f: any) => [f.id, { name: String(f.name).slice(0, 60), options: new Map((f.options ?? []).map((o: any) => [o.id, String(o.value?.text ?? '')])) }]))
  for (const a of [...(j.actions ?? [])].reverse()) if (a.type === 'commentCard' && a.data?.card?.id) talk.set(a.data.card.id, [...(talk.get(a.data.card.id) ?? []), `**${a.memberCreator?.fullName ?? 'Someone'}**, ${String(a.date).slice(0, 10)}\n${a.data.text}`])
  const names = new Set<string>(), keep = (c: any) => { const f: Record<string, string> = {}, m = (c.idMembers ?? []).map((i: string) => who.get(i)).filter(Boolean).join(', '); if (m) f.Assignee = m; for (const x of c.customFieldItems ?? []) { const d = custom.get(x.idCustomField), v = x.idValue ? d?.options.get(x.idValue) : Object.values(x.value ?? {})[0]; if (d && v != null && v !== '') f[d.name] = String(v).slice(0, 2000) } const l = (c.labels ?? []).map((y: any) => y.name).filter(Boolean).join(', '); if (l) f.Labels = l; Object.keys(f).forEach(k => names.add(k)); return f }
  const cards = j.cards.filter((c: any) => !c.closed && lists.some((l: any) => l.id === c.idList)).sort((a: any, b: any) => a.pos - b.pos).map((c: any) => ({
    title: String(c.name), fields: keep(c), start: c.start ? dateKey(c.start) : null, createdAt: parseInt(String(c.id).slice(0, 8), 16) * 1000 || null,
    notes: [String(c.desc ?? ''), (c.attachments ?? []).filter((x: any) => /^https?:/.test(x.url)).map((x: any) => `[${x.name || x.url}](${x.url})`).join('\n'), talk.has(c.id) ? `## Comments\n\n${talk.get(c.id)!.join('\n\n')}` : ''].filter(Boolean).join('\n\n'), due: c.due ? dateKey(c.due) : null,
    column: c.dueComplete ? doneIndex : lists.findIndex((l: any) => l.id === c.idList),
    labels: [...new Set((c.idLabels ?? []).map((id: string) => labelOf.get(id)).filter((x: unknown): x is number => x != null))] as number[],
    checklist: checklists.get(c.id) ?? [],
  }))
  return { name: String(j.name ?? 'Trello board'), columns: cols, doneIndex, cards, fields: [...names] }
}

export function isBackup(j: any): boolean {
  return j?.app === 'desk' && j.v === 1 && ['spaces', 'columns', 'cards', 'events'].every(k => Array.isArray(j[k]))
}
