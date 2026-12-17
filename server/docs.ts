/*
 * Where rooms and documents are kept. One server: files in data/rooms, as always. Several servers on
 * one Postgres: in the database, so any of them can open any document, and one going down loses
 * nothing. Either way a document is what it last looked like, plus the changes since; replaying a
 * change twice is harmless, which is what makes all of this simple.
 */
import fs from 'node:fs'
import path from 'node:path'
import * as Y from 'yjs'
import { app } from './api'
import { config } from './config'
import { log } from './http'

/** Pure: changes as length-prefixed records, and back. A half-written last record (a crash) is ignored. */
export function pack(updates: Uint8Array[]) {
  const b = Buffer.alloc(updates.reduce((n, u) => n + 4 + u.length, 0)); let o = 0
  for (const u of updates) { b.writeUInt32LE(u.length, o); b.set(u, o + 4); o += 4 + u.length }
  return b
}
export function unpack(b: Buffer) {
  const out: Uint8Array[] = []
  for (let o = 0; o + 4 <= b.length;) { const n = b.readUInt32LE(o); if (o + 4 + n > b.length) break; out.push(new Uint8Array(b.subarray(o + 4, o + 4 + n))); o += 4 + n }
  return out
}
/** Damaged changes are skipped, not fatal. */
export const replay = (doc: Y.Doc, id: string, list: Uint8Array[], origin?: unknown) => { for (const u of list) try { Y.applyUpdate(doc, u, origin) } catch (e) { log('skipped a damaged change in', id, (e as Error).message) } }

export interface Keep {
  has(id: string): Promise<boolean>
  read(id: string): Promise<Uint8Array[]>
  /** Add changes. Says how big the log has become, and a number other servers can fetch them by. */
  add(id: string, list: Uint8Array[]): Promise<{ size: number; seq?: number }>
  size(id: string): Promise<number>
  /** Make one of many. */
  fold(id: string, doc: Y.Doc): Promise<void>
  /** Just these, if they're still separate. */
  one?(id: string, seq: number): Promise<Uint8Array[] | null>
}
const fileOf = (id: string) => path.join(config.rooms, `${id}.bin`), logOf = (id: string) => path.join(config.rooms, `${id}.log`)
const files: Keep = {
  has: async id => fs.existsSync(fileOf(id)) || fs.existsSync(logOf(id)),
  async read(id) { const out: Uint8Array[] = []; if (fs.existsSync(fileOf(id))) out.push(new Uint8Array(await fs.promises.readFile(fileOf(id)))); if (fs.existsSync(logOf(id))) out.push(...unpack(await fs.promises.readFile(logOf(id)))); return out },
  async add(id, list) { const b = pack(list); await fs.promises.mkdir(config.rooms, { recursive: true }); await fs.promises.appendFile(logOf(id), b); return { size: b.length } },
  size: async id => (fs.existsSync(logOf(id)) ? fs.statSync(logOf(id)).size : 0),
  async fold(id, doc) {
    const tmp = fileOf(id) + '.tmp', f = await fs.promises.open(tmp, 'w')
    try { await f.writeFile(Y.encodeStateAsUpdate(doc)); await f.sync() } finally { await f.close() }
    await fs.promises.rename(tmp, fileOf(id)) // atomic: never a half-written document
    await fs.promises.rm(logOf(id), { force: true })
  },
}
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64'), un64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'))
const shared: Keep = {
  has: async id => !!await app.db.get('SELECT 1 AS x FROM doc_log WHERE id = ? LIMIT 1', id) || files.has(id),
  async read(id) {
    const rows = await app.db.all<{ data: string }>('SELECT data FROM doc_log WHERE id = ? ORDER BY seq', id)
    if (!rows.length && await files.has(id)) { const had = await files.read(id); if (had.length) await shared.add(id, had); return had } // from before there were several servers
    return rows.flatMap(r => unpack(Buffer.from(un64(r.data))))
  },
  async add(id, list) { const b = pack(list), r = await app.db.get<{ seq: number }>('INSERT INTO doc_log (id, data, size) VALUES (?, ?, ?) RETURNING seq', id, b64(b), b.length); return { size: b.length, seq: r!.seq } },
  size: async id => (await app.db.get<{ n: number }>('SELECT COALESCE(SUM(size), 0) AS n FROM doc_log WHERE id = ? AND folded = 0', id))?.n ?? 0,
  // Only what was read is replaced, so a change another server adds meanwhile stays as it is.
  async fold(id) { await app.db.tx(async q => {
    const rows = await q.all<{ seq: number; data: string }>('SELECT seq, data FROM doc_log WHERE id = ? ORDER BY seq FOR UPDATE', id); if (rows.length < 2) return
    const doc = new Y.Doc(); replay(doc, id, rows.flatMap(r => unpack(Buffer.from(un64(r.data))))); const b = pack([Y.encodeStateAsUpdate(doc)]); doc.destroy()
    for (let i = 0; i < rows.length; i += 500) { const some = rows.slice(i, i + 500); await q.run(`DELETE FROM doc_log WHERE seq IN (${some.map(() => '?').join(',')})`, ...some.map(r => r.seq)) }
    await q.run('INSERT INTO doc_log (id, data, size, folded) VALUES (?, ?, ?, 1)', id, b64(b), b.length)
  }) },
  async one(id, seq) { const r = await app.db.get<{ data: string }>('SELECT data FROM doc_log WHERE seq = ? AND id = ?', seq, id); return r ? unpack(Buffer.from(un64(r.data))) : null },
}
export const many = () => app.db?.kind === 'postgres'
export const keep = (): Keep => (many() ? shared : files)
export async function startDocs() {
  fs.mkdirSync(config.rooms, { recursive: true })
  if (many()) await app.db.script('CREATE TABLE IF NOT EXISTS doc_log (seq BIGSERIAL PRIMARY KEY, id TEXT NOT NULL, data TEXT NOT NULL, size INTEGER NOT NULL, folded INTEGER NOT NULL DEFAULT 0);\nCREATE INDEX IF NOT EXISTS doc_log_id ON doc_log(id, seq)')
}
/** A document as it is now, without joining it. */
export async function readDoc(id: string): Promise<Y.Doc> { const doc = new Y.Doc(); replay(doc, id, await keep().read(id)); return doc }
