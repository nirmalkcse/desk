/*
 * The database. SQLite, built into Node, with nothing to install; or Postgres when DATABASE_URL is set
 * and one machine is no longer enough. The same SQL runs on both, so there's one Desk, not two.
 * Placeholders are `?`. A transaction has the database to itself: on SQLite everything shares one
 * connection, so other work waits its turn rather than slipping inside.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { config } from './config'

export type Val = string | number | null
export type Row = Record<string, any>
export interface Sql {
  all<T = Row>(sql: string, ...v: Val[]): Promise<T[]>
  get<T = Row>(sql: string, ...v: Val[]): Promise<T | undefined>
  /** Returns how many rows changed. */
  run(sql: string, ...v: Val[]): Promise<number>
}
export interface Db extends Sql {
  kind: 'sqlite' | 'postgres'
  tx<T>(f: (q: Sql) => Promise<T>): Promise<T>
  script(sql: string): Promise<void>
  close(): Promise<void>
  /** Tell every Desk server something, this one included. */
  tell(channel: string, text: string): Promise<void>
  hear(f: (channel: string, text: string) => void): Promise<void>
  /** Do this while no other Desk server is doing the same (starting up, mostly). */
  alone<T>(f: () => Promise<T>): Promise<T>
  /** A secret of ours, made once and the same on every server. */
  secret(name: string): Promise<string>
}

const secretIn = async (q: Sql, name: string) => { const k = `secret:${name}`; await q.run('INSERT INTO desk_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING', k, crypto.randomBytes(32).toString('hex')); return (await q.get<{ value: string }>('SELECT value FROM desk_meta WHERE key = ?', k))!.value }
export function sqlite(file: string): Db {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true })
  const d = new DatabaseSync(file), made = new Map<string, StatementSync>(), ears: ((c: string, t: string) => void)[] = []
  d.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 4000;')
  const st = (s: string) => { let x = made.get(s); if (!x) { if (made.size > 400) made.clear(); made.set(s, x = d.prepare(s)) } return x }
  const raw: Sql = { all: async (s, ...v) => st(s).all(...v) as any, get: async (s, ...v) => st(s).get(...v) as any, run: async (s, ...v) => Number(st(s).run(...v).changes) }
  let line: Promise<unknown> = Promise.resolve(), busy = 0
  const turn = <T,>(f: () => Promise<T>): Promise<T> => { const p = line.then(f, f); line = p.catch(() => {}); return p }
  return {
    kind: 'sqlite',
    // No transaction going on: straight through. Otherwise get in line.
    all: (s, ...v) => (busy ? turn(() => raw.all(s, ...v)) : raw.all(s, ...v)) as any, get: (s, ...v) => (busy ? turn(() => raw.get(s, ...v)) : raw.get(s, ...v)) as any, run: (s, ...v) => (busy ? turn(() => raw.run(s, ...v)) : raw.run(s, ...v)),
    tx(f) { busy++; return turn(async () => { d.exec('BEGIN IMMEDIATE'); try { const r = await f(raw); d.exec('COMMIT'); return r } catch (e) { d.exec('ROLLBACK'); throw e } }).finally(() => { busy-- }) },
    script: async s => { d.exec(s) }, close: async () => { await line; d.close() },
    tell: async (c, t) => { ears.forEach(f => f(c, t)) }, hear: async f => { ears.push(f) }, secret: n => secretIn(raw, n), alone: f => f(),
  }
}

/** Pure: `?` to `$1`, leaving quoted text alone. */
export const numbered = (s: string) => { let n = 0; return s.replace(/'(?:[^']|'')*'|\?/g, m => (m === '?' ? `$${++n}` : m)) }

/** Anything that can run Postgres queries: a pool in real life, an in-memory one in tests. */
export interface PgLike { query(s: string, v?: unknown[]): Promise<{ rows: any[]; rowCount?: number | null; affectedRows?: number }> }
export function postgres(main: PgLike, take: () => Promise<PgLike & { release?: () => void }>, more: Pick<Db, 'close' | 'tell' | 'hear'>): Db {
  const on = (q: PgLike): Sql => ({
    all: async (s, ...v) => (await q.query(numbered(s), v)).rows, get: async (s, ...v) => (await q.query(numbered(s), v)).rows[0], run: async (s, ...v) => { const r = await q.query(numbered(s), v); return r.rowCount ?? r.affectedRows ?? 0 },
  })
  return {
    kind: 'postgres', ...on(main), ...more, secret: n => secretIn(on(main), n),
    async alone(f) { const c = await take(); try { await c.query('SELECT pg_advisory_lock(733112)'); return await f() } finally { await c.query('SELECT pg_advisory_unlock(733112)').catch(() => {}); c.release?.() } },
    async tx(f) { const c = await take(); try { await c.query('BEGIN'); const r = await f(on(c)); await c.query('COMMIT'); return r } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e } finally { c.release?.() } },
    script: async s => { for (const x of s.split(/;\s*(?:\n|$)/)) if (x.trim()) await main.query(x) },
  }
}
async function connect(url: string): Promise<Db> {
  const { default: pg } = await import('pg')
  pg.types.setTypeParser(20, Number) // times and counts fit a number with room to spare
  const pool = new pg.Pool({ connectionString: url, max: Number(process.env.DB_POOL ?? 12) }), ears: ((c: string, t: string) => void)[] = []
  pool.on('error', e => console.log(new Date().toISOString(), 'database', e.message))
  let ear: import('pg').PoolClient | null = null
  let lost = false
  // Messages between servers are small; a big one is left in a table and its name is passed on.
  const listen = async () => {
    let c: import('pg').PoolClient | null = null
    try {
      c = await pool.connect(); const gone = () => { if (ear !== c) return; ear = null; lost = true; try { c!.release(true) } catch { /* already gone */ } setTimeout(listen, 1000) }
      c.on('error', gone); c.on('end', gone)
      c.on('notification', n => { void (async () => { let [ch, t] = JSON.parse(n.payload ?? '[]'); if (ch === '*') { const r = (await pool.query('SELECT text FROM desk_notes WHERE id = $1', [t])).rows[0]; if (!r) return; [ch, t] = JSON.parse(r.text) } for (const f of ears) f(ch, t) })().catch(() => { /* not ours */ }) })
      await c.query('LISTEN desk'); ear = c; if (lost) { lost = false; ears.forEach(f => f('again', '')) } // whatever was said while we were away, we missed
    } catch { lost = true; try { c?.release(true) } catch { /* fine */ } setTimeout(listen, 2000) }
  }
  { const c = await pool.connect(); try { await c.query('SELECT pg_advisory_lock(733111)'); await c.query('CREATE TABLE IF NOT EXISTS desk_notes (id TEXT PRIMARY KEY, text TEXT NOT NULL, at BIGINT NOT NULL)') } finally { await c.query('SELECT pg_advisory_unlock(733111)').catch(() => {}); c.release() } }
  return postgres(pool, () => pool.connect(), { close: async () => { ear?.release(true); await pool.end() }, tell: async (c, t) => { const m = JSON.stringify([c, t]); if (Buffer.byteLength(m) < 7900) await pool.query('SELECT pg_notify($1, $2)', ['desk', m]); else { const id = crypto.randomUUID(); await pool.query('INSERT INTO desk_notes (id, text, at) VALUES ($1, $2, $3)', [id, m, Date.now()]); await pool.query('SELECT pg_notify($1, $2)', ['desk', JSON.stringify(['*', id])]); if (Math.random() < 0.02) await pool.query('DELETE FROM desk_notes WHERE at < $1', [Date.now() - 60_000]) } }, hear: async f => { ears.push(f); if (!ear) await listen() } })
}
export const openDb = async (): Promise<Db> => (process.env.DATABASE_URL ? connect(process.env.DATABASE_URL) : sqlite(config.db))
