/*
 * Moving in from somewhere else. Each tool's own export file is understood for what it is: epics and
 * projects become goals, small sub-tasks become checklist steps, "blocked by" becomes waiting, and
 * anything Desk has no place for becomes a field, so nothing is left behind. Pure.
 */
import { parseCSV, dateKey, type Plan } from './io'
import type { ImportedCard } from './store'

export type Source = 'Jira' | 'Asana' | 'Linear' | 'a spreadsheet'
const DONE = /^(done|complete|completed|finished|closed|resolved|shipped|launched|cancell?ed|duplicate|won.?t (do|fix))$/i
const low = (s: string) => s.trim().toLowerCase()
/** Pure: whose file this is, from its first row. */
export function sourceOf(head: string[]): Source {
  const h = new Set(head.map(low)), all = (...n: string[]) => n.every(x => h.has(x))
  if (all('summary', 'issue key')) return 'Jira'
  if (all('task id', 'section/column') || all('task id', 'created at', 'name')) return 'Asana'
  if (all('id', 'team', 'title', 'status') && (h.has('cycle number') || h.has('estimate'))) return 'Linear'
  return 'a spreadsheet'
}
const PRI: [RegExp, number][] = [[/urgent|highest|blocker|critical|p0/i, 4], [/high|major|p1/i, 3], [/medium|normal|p2/i, 2], [/low|minor|trivial|p3|p4/i, 1]]
export const priorityOf = (v: string) => (v.trim() ? PRI.find(([r]) => r.test(v))?.[1] ?? 0 : 0)
/** Jira's own marks, as the plain Markdown people read. */
export const fromJira = (t: string) => t.replace(/\r\n/g, '\n').replace(/^h([1-6])\.\s*/gm, (_m, n) => '#'.repeat(Number(n)) + ' ').replace(/\{code(?::[^}]*)?\}|\{noformat\}/g, '```').replace(/\[([^\]|\n]+)\|([^\]\s|]+)(?:\|[^\]]*)?\]/g, '[$1]($2)').replace(/\[~(?:accountid:)?([^\]]+)\]/g, '@$1').replace(/\{color[^}]*\}|\{panel[^}]*\}|\{quote\}/g, '').replace(/^\*\*\s/gm, '  - ').replace(/^[*#]\s/gm, '- ').replace(/(^|[\s(])\*([^\s*](?:[^*\n]*[^\s*])?)\*(?=[\s).,;:!?]|$)/gm, '$1**$2**').trim()
const when = (v: string) => { const t = Date.parse(v); return Number.isNaN(t) ? (dateKey(v) ? Date.parse(dateKey(v)!) : null) : t }
/** "12/Mar/26 4:05 PM", as Jira writes it, as well as everything else. */
const day = (v: string) => { const m = /^(\d{1,2})[/ -]([A-Za-z]{3})[/ -](\d{2,4})/.exec(v.trim()); return m ? dateKey(`${m[1]} ${m[2]} ${m[3].length === 2 ? '20' + m[3] : m[3]}`) : dateKey(v) }
const moment = (v: string) => { const d = day(v); return /^\d{1,2}[/ -][A-Za-z]{3}/.test(v.trim()) && d ? Date.parse(d + 'T12:00:00') : when(v) }

interface Map_ { title: string[]; notes: string[]; status: string[]; due: string[]; start: string[]; priority: string[]; points: string[]; key: string[]; parent: string[]; blocked: string[]; blocking: string[]; type: string[]; created: string[]; done: string[]; goal: string[]; comment: string[]; labels: string[]; /** Not worth keeping: ids, links to itself, counts. */ drop: RegExp }
const MAPS: Record<Exclude<Source, 'a spreadsheet'>, Map_> = {
  Jira: { title: ['summary'], notes: ['description'], status: ['status'], due: ['due date', 'due'], start: ['custom field (start date)', 'start date'], priority: ['priority'], points: ['custom field (story points)', 'custom field (story point estimate)', 'story points'], key: ['issue key'], parent: ['parent', 'parent key', 'parent id', 'custom field (epic link)'], blocked: ['inward issue link (blocks)'], blocking: ['outward issue link (blocks)'], type: ['issue type'], created: ['created'], done: ['resolved'], goal: [], comment: ['comment'], labels: ['labels'], drop: /^(issue id|project (key|id|type|lead|description|url|lead id)|.* id|status category.*|last viewed|updated|votes|watchers( id)?|custom field \((rank|.*\[chart\].*|development|issue color|epic (color|name|status))\)|parent summary|security level|work ratio|σ .*|inward issue link.*|outward issue link.*|log work)$/i },
  Asana: { title: ['name'], notes: ['notes', 'description'], status: ['section/column', 'section'], due: ['due date'], start: ['start date'], priority: ['priority'], points: ['story points', 'estimate', 'points'], key: ['task id'], parent: ['parent task'], blocked: ['blocked by (dependencies)'], blocking: ['blocking (dependencies)'], type: [], created: ['created at'], done: ['completed at'], goal: [], comment: [], labels: ['tags'], drop: /^(last modified|assignee email|projects)$/i },
  Linear: { title: ['title'], notes: ['description'], status: ['status'], due: ['due date'], start: [], priority: ['priority'], points: ['estimate'], key: ['id'], parent: ['parent issue'], blocked: ['blocked by'], blocking: ['blocks', 'blocking'], type: [], created: ['created'], done: ['completed', 'canceled'], goal: ['project'], comment: [], labels: ['labels'], drop: /^(uuid|team|.* id|updated|started|triaged|archived|cycle (start|end|number)|creator email|sla status)$/i },
}

/** Any of the three, or plain CSV, as a plan for a space. */
export function planFromTable(text: string, name: string, plain: (t: string, n: string) => Plan): Plan & { from: Source } {
  const [head, ...rows] = parseCSV(text.replace(/^﻿/, '')); if (!head) throw new Error('The file is empty.')
  const from = sourceOf(head); if (from === 'a spreadsheet') return { ...plain(text, name), from }
  const m = MAPS[from], cols = head.map(low), used = new Set<number>(), at = (names: string[]) => { const out: number[] = []; cols.forEach((h, i) => { if (names.includes(h)) { out.push(i); used.add(i) } }); return out }
  const ix = Object.fromEntries((Object.keys(m) as (keyof Map_)[]).filter(k => k !== 'drop').map(k => [k, at(m[k] as string[])])) as Record<Exclude<keyof Map_, 'drop'>, number[]>
  const vals = (r: string[], i: number[]) => i.map(x => (r[x] ?? '').trim()).filter(Boolean), one = (r: string[], i: number[]) => vals(r, i)[0] ?? ''
  // Whatever's left and filled in somewhere becomes a field. Columns that repeat (Jira's way with lists) are put together.
  const rest = new Map<string, number[]>(); cols.forEach((h, i) => { if (!h || used.has(i) || m.drop.test(h) || !rows.some(r => (r[i] ?? '').trim())) return; const n = head[i].trim().replace(/^Custom field \((.*)\)$/i, '$1'); rest.set(n, [...(rest.get(n) ?? []), i]) })
  if (ix.labels.length) rest.set('Labels', [...(rest.get('Labels') ?? []), ...ix.labels])
  if (ix.type.length && new Set(rows.map(r => low(one(r, ix.type)))).size > 1) rest.set('Type', ix.type)
  const keep = [...rest].filter(([, i]) => rows.some(r => vals(r, i).length)).slice(0, 24), over = [...rest].slice(24)
  const items = rows.map(r => ({ r, title: one(r, ix.title), key: one(r, ix.key), id: from === 'Jira' ? (r[cols.indexOf('issue id')] ?? '').trim() : '', parent: one(r, ix.parent), epic: from === 'Jira' && low(one(r, ix.type)) === 'epic' })).filter(x => x.title)
  // A parent is named by key in some files, by number or by title in others.
  const find = new Map<string, (typeof items)[number]>(); for (const x of items) { if (!find.has(x.title)) find.set(x.title, x); if (x.id) find.set(x.id, x); if (x.key) find.set(x.key, x) }
  const goals: NonNullable<Plan['goals']> = [], goalAt = new Map<string, number>(), goal = (n: string, why = '', due: string | null = null) => { if (!goalAt.has(n)) { goalAt.set(n, goals.length); goals.push({ name: n, why, due }) } return goalAt.get(n)! }
  for (const x of items) if (x.epic) goal(x.title, fromJira(one(x.r, ix.notes)), day(one(x.r, ix.due)))
  let names = [...new Set(items.filter(x => !x.epic).map(x => one(x.r, ix.status)).filter(Boolean))]; if (!names.length) names = ['To do', 'Doing']
  // In the order work flows, not the order the rows happened to be in.
  const flow = (n: string) => (/^(triage|ideas?)/i.test(n) ? 0 : /backlog|untitled|later/i.test(n) ? 1 : /to.?do|open|new|selected|ready|planned|unstarted|next/i.test(n) ? 2 : /progress|doing|develop|building|started/i.test(n) ? 3 : /block|hold|waiting/i.test(n) ? 4 : /review|qa|test|verify|approv/i.test(n) ? 5 : DONE.test(n) ? (/^(cancell?ed|duplicate|won)/i.test(n) ? 8 : 7) : 3.5)
  names = names.map((n, i) => ({ n, i })).sort((a, b) => flow(a.n) - flow(b.n) || a.i - b.i).map(x => x.n)
  // A space has one finished column. Cards that ended another way (cancelled, released) go there too, and say how.
  const last = names.find(n => DONE.test(n) && !/^(cancell?ed|duplicate|won)/i.test(n)) ?? 'Done'; names = [...names.filter(n => !DONE.test(n)), last]; const doneIndex = names.length - 1
  const steps = new Map<string, { text: string; done: boolean }[]>(), cards: ImportedCard[] = [], finished = (x: (typeof items)[number]) => DONE.test(one(x.r, ix.status)) || !!one(x.r, ix.done)
  const waits = new Map<string, string[]>(), wait = (who: string, on: string) => { if (who && on) waits.set(who, [...new Set([...(waits.get(who) ?? []), on])]) }, split = (v: string[]) => v.flatMap(x => (from === 'Asana' ? [x, ...x.split(/,\s*/)] : x.split(/[,;]\s*/)))
  for (const x of items) { const me = x.key || x.title; for (const b of split(vals(x.r, ix.blocked))) wait(me, find.get(b)?.key || find.get(b)?.title || ''); for (const b of split(vals(x.r, ix.blocking))) { const o = find.get(b); if (o) wait(o.key || o.title, me) } }
  for (const x of items) {
    if (x.epic) continue
    const up = x.parent ? find.get(x.parent) : undefined, notes = one(x.r, ix.notes), small = up && !up.epic && !notes && !one(x.r, ix.due) && !waits.has(x.key || x.title) && !items.some(y => y.parent && find.get(y.parent) === x)
    if (small) { const k = up.key || up.title; steps.set(k, [...(steps.get(k) ?? []), { text: x.title, done: finished(x) }]); continue }
    const st = one(x.r, ix.status), closed = finished(x), said = vals(x.r, ix.comment).map(c => { const p = /^([^;]{4,40});([^;]*);([\s\S]+)$/.exec(c); return p ? `**${p[2] || 'Someone'}**, ${p[1]}\n${fromJira(p[3])}` : fromJira(c) })
    const more = over.flatMap(([n, i]) => (vals(x.r, i).length ? [`${n}: ${vals(x.r, i).join(', ')}`] : [])), pts = Number(one(x.r, ix.points)), why = x.parent && up?.epic ? up.title : one(x.r, ix.goal)
    const fields: Record<string, string> = {}; for (const [n, i] of keep) { const v = [...new Set(vals(x.r, i))].join(', '); if (v) fields[n] = v.slice(0, 2000) } if (x.key && from !== 'Asana') fields[`${from} key`] = x.key; if (up && !up.epic) fields['Part of'] = up.title; else if (x.parent && !up) fields['Part of'] = x.parent
    if (closed && st && DONE.test(st) && st !== last) fields['Closed as'] = st
    cards.push({ title: x.title, notes: [from === 'Jira' ? fromJira(notes) : notes, more.join('\n'), said.length ? `## Comments\n\n${said.join('\n\n')}` : ''].filter(Boolean).join('\n\n'), due: day(one(x.r, ix.due)), start: day(one(x.r, ix.start)), column: closed ? doneIndex : Math.max(0, names.indexOf(st)), priority: priorityOf(one(x.r, ix.priority)), points: Number.isFinite(pts) && one(x.r, ix.points) ? pts : null, createdAt: moment(one(x.r, ix.created)), doneAt: closed ? moment(one(x.r, ix.done)) : null, key: x.key || x.title, goal: why ? goal(why) : undefined, fields })
  }
  for (const c of cards) { const s = steps.get(c.key!); if (s) c.checklist = s; c.waits = (waits.get(c.key!) ?? []).filter(k => k && k !== c.key) }
  const names_ = new Set(cards.flatMap(c => Object.keys(c.fields ?? {})))
  return { name, columns: names, doneIndex, cards, goals, fields: [...names_], from }
}
