import type { Card, State } from './types'
import { colsOf, cardsIn, liveSpaces, type ImportedCard } from './store'
import { keyOf, todayKey } from './dates'

const LABELS = ['Oxblood', 'Cognac', 'Brass', 'Olive', 'Pine', 'Slate', 'Ink', 'Plum']
const PRIORITY = ['', 'Low', 'Medium', 'High', 'Urgent']

// ---------- export ----------

export function backupJSON(s: State) {
  const { v, spaces, columns, cards, events, sprints } = s
  return JSON.stringify({ app: 'desk', v, exportedAt: new Date().toISOString(), spaces, columns, cards, events, sprints }, null, 1)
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

const icsText = (t: string) => t.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
/** Fold long lines at 75 octets as RFC 5545 asks. */
const fold = (l: string) => l.length <= 74 ? l : l.match(/.{1,74}/g)!.join('\r\n ')
export function toICS(s: State) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')
  const ev = s.cards.filter(c => c.due && !c.archivedAt).flatMap(c => {
    const d = c.due!.replace(/-/g, '')
    const when = c.time
      ? [`DTSTART:${d}T${c.time.replace(':', '')}00`, `DURATION:PT30M`]
      : [`DTSTART;VALUE=DATE:${d}`, `DURATION:P1D`]
    return ['BEGIN:VEVENT', `UID:${c.id}@desk`, `DTSTAMP:${stamp}`, ...when, `SUMMARY:${icsText((c.doneAt ? '✓ ' : '') + c.title)}`, ...(c.notes ? [`DESCRIPTION:${icsText(c.notes.slice(0, 1000))}`] : []), 'END:VEVENT']
  })
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Desk//Desk tracker//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Desk', ...ev, 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n'
}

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

const dateKey = (v: string): string | null => {
  const t = v.trim()
  if (!t) return null
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10)
  const d = new Date(t)
  return isNaN(d.getTime()) ? null : keyOf(d)
}

export interface Plan { name: string; columns: string[]; doneIndex: number; cards: ImportedCard[] }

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
  const cards = j.cards.filter((c: any) => !c.closed && lists.some((l: any) => l.id === c.idList)).sort((a: any, b: any) => a.pos - b.pos).map((c: any) => ({
    title: String(c.name), notes: String(c.desc ?? ''), due: c.due ? dateKey(c.due) : null,
    column: c.dueComplete ? doneIndex : lists.findIndex((l: any) => l.id === c.idList),
    labels: [...new Set((c.idLabels ?? []).map((id: string) => labelOf.get(id)).filter((x: unknown): x is number => x != null))] as number[],
    checklist: checklists.get(c.id) ?? [],
  }))
  return { name: String(j.name ?? 'Trello board'), columns: cols, doneIndex, cards }
}

export function isBackup(j: any): boolean {
  return j?.app === 'desk' && j.v === 1 && ['spaces', 'columns', 'cards', 'events'].every(k => Array.isArray(j[k]))
}
