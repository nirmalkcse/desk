/*
 * Finding anything: cards, notes, comments, documents, decisions, across every space you can open, and
 * nothing from any you can't. SQLite and Postgres each have good full-text search built in, so there's
 * no extra service to run. The index follows changes as they happen and is rebuilt if it's missing.
 */
import { app, get } from './api'
import { slow } from './auth'
import { after } from './hub'
import { roleIn, spacesOf } from './access'
import { log } from './http'

interface Entry { space: string; kind: string; id: string; title: string; body: string; card?: string | null }
const pg = () => app.db.kind === 'postgres'
async function put(e: Entry) {
  await drop(e.space, e.kind, e.id)
  if (!e.title.trim() && !e.body.trim()) return
  const v = [e.space, e.kind, e.id, e.card ?? null, e.title.slice(0, 500), e.body.slice(0, 60_000)] as const
  if (pg()) await app.db.run("INSERT INTO finder (space_id, kind, id, card, title, body, words) VALUES (?, ?, ?, ?, ?, ?, setweight(to_tsvector('simple', ?), 'A') || to_tsvector('simple', ?))", ...v, v[4], v[5])
  else await app.db.run('INSERT INTO finder (rowid, space_id, kind, id, card, title, body) VALUES (?, ?, ?, ?, ?, ?, ?)', await rid(e.space, e.kind, e.id), ...v)
}
/** SQLite's search table can only find a row quickly by its number, so each thing keeps one. Without it, every change read the whole index. */
const rid = async (space: string, kind: string, id: string) => (await app.db.get<{ rid: number }>('INSERT INTO finder_keys (key) VALUES (?) ON CONFLICT (key) DO UPDATE SET key = excluded.key RETURNING rid', `${space} ${kind} ${id}`))!.rid
const drop = async (space: string, kind: string, id: string) => { if (pg()) await app.db.run('DELETE FROM finder WHERE space_id = ? AND kind = ? AND id = ?', space, kind, id); else { const k = await app.db.get<{ rid: number }>('SELECT rid FROM finder_keys WHERE key = ?', `${space} ${kind} ${id}`); if (k) await app.db.run('DELETE FROM finder WHERE rowid = ?', k.rid) } }

/** Pure: what's worth finding in a row. */
export function entryOf(space: string, kind: string, id: string, d: Record<string, any>): Entry | null {
  if (kind === 'cards') return d.archivedAt ? null : { space, kind: 'card', id, title: String(d.title ?? ''), body: [d.notes, ...(d.checklist ?? []).map((x: any) => x.text), ...Object.entries(d).filter(([k, v]) => k.startsWith('f:') && typeof v === 'string').map(([, v]) => v)].filter(Boolean).join('\n') }
  if (kind === 'comments') return { space, kind: 'comment', id, card: d.card, title: '', body: `${d.name}: ${d.text}` }
  if (kind === 'things' && !d.archivedAt && ['doc', 'decision', 'goal'].includes(d.type)) return d.type === 'doc' ? { space, kind: 'doc-title', id, title: d.name, body: '' } : { space, kind: d.type, id, title: d.name, body: String(d.data?.why ?? '') }
  return null
}
export async function docText(space: string, id: string, title: string, text: string) { await put({ space, kind: 'doc', id, title, body: text }) }

after.push((space, _by, changes) => void (async () => {
  for (const c of changes) { if (!['cards', 'comments', 'things'].includes(c.k)) continue; const e = c.now && entryOf(space, c.k, c.id, c.now); if (e) await put(e); else for (const k of { cards: ['card'], comments: ['comment'], things: ['doc', 'doc-title', 'decision', 'goal'] }[c.k as 'cards']!) await drop(space, k, c.id) }
})().catch(e => log('finder', (e as Error).message)))

export async function startSearch() {
  const there = await (pg() ? app.db.get("SELECT 1 AS x FROM information_schema.tables WHERE table_name = 'finder'") : app.db.get("SELECT 1 AS x FROM sqlite_master WHERE name = 'finder_keys'"))
  if (!there && !pg()) await app.db.script('DROP TABLE IF EXISTS finder') // from before rows had numbers: built again below
  if (there) return
  if (pg()) await app.db.script('CREATE TABLE IF NOT EXISTS finder (space_id TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, card TEXT, title TEXT NOT NULL, body TEXT NOT NULL, words tsvector NOT NULL);\nCREATE INDEX IF NOT EXISTS finder_words ON finder USING GIN (words);\nCREATE INDEX IF NOT EXISTS finder_id ON finder (space_id, kind, id)')
  else await app.db.script("CREATE TABLE finder_keys (rid INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE);\nCREATE VIRTUAL TABLE finder USING fts5(space_id UNINDEXED, kind UNINDEXED, id UNINDEXED, card UNINDEXED, title, body, tokenize = 'unicode61 remove_diacritics 2', prefix = '2 3')")
  let n = 0
  for (let last = ''; ;) { const rows = await app.db.all("SELECT space_id, kind, id, data FROM space_rows WHERE gone = 0 AND kind IN ('cards', 'comments', 'things') AND space_id || kind || id > ? ORDER BY space_id || kind || id LIMIT 500", last); for (const r of rows) { const e = entryOf(r.space_id, r.kind, r.id, JSON.parse(r.data)); if (e) { await put(e); n++ } } if (rows.length < 500) break; last = rows.at(-1)!.space_id + rows.at(-1)!.kind + rows.at(-1)!.id }
  if (n) log('built the search index', n)
}

/** Pure: what someone typed, as whole-word prefixes that all have to be there. Nothing they type can be read as a command. */
export const words = (q: string) => (q.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 8)
export async function find(user: string, q: string, limit = 20) {
  const w = words(q); if (!w.length) return []
  const mine = (await spacesOf(user)).map(s => s.id); if (!mine.length) return []
  const where = mine.slice(0, 900), marks = where.map(() => '?').join(',')
  const rows = pg()
    ? await app.db.all(`SELECT space_id, kind, id, card, title, ts_headline('simple', CASE WHEN body = '' THEN title ELSE body END, to_tsquery('simple', ?), 'StartSel=⟦,StopSel=⟧,MaxWords=18,MinWords=6') AS snip FROM finder WHERE words @@ to_tsquery('simple', ?) AND space_id IN (${marks}) ORDER BY ts_rank(words, to_tsquery('simple', ?)) DESC LIMIT ${limit * 2}`, w.map(x => `${x}:*`).join(' & '), w.map(x => `${x}:*`).join(' & '), ...where, w.map(x => `${x}:*`).join(' & '))
    : await app.db.all(`SELECT space_id, kind, id, card, title, snippet(finder, 5, '⟦', '⟧', '…', 16) AS snip FROM finder WHERE finder MATCH ? AND space_id IN (${marks}) ORDER BY bm25(finder, 0, 0, 0, 0, 6, 1) LIMIT ${limit * 2}`, w.map(x => `"${x}"*`).join(' '), ...where)
  // One line each: a document found by its title and its words is still one document.
  const seen = new Set<string>(), out = []
  for (const r of rows) { const kind = r.kind === 'doc-title' ? 'doc' : r.kind, k = kind + r.id; if (seen.has(k)) continue; seen.add(k); if (!await roleIn(r.space_id, user)) continue; out.push({ space: r.space_id, kind, id: r.id, card: r.card, title: r.title, snip: r.snip }); if (out.length >= limit) break }
  return out
}
get('search', a => { slow(`find:${a.me.id}`, 240); return find(a.me.id, a.q('q')) })
