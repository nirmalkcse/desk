/*
 * The database. SQLite, built into Node, with nothing to install; or Postgres when DATABASE_URL is set
 * and one machine is no longer enough. The same SQL runs on both, so there's one Desk, not two.
 * Placeholders are `?`. A transaction has the database to itself: on SQLite everything shares one
 * connection, so other work waits its turn rather than slipping inside.
 */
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
}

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
    tell: async (c, t) => { ears.forEach(f => f(c, t)) }, hear: async f => { ears.push(f) },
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
    kind: 'postgres', ...on(main), ...more,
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
  const listen = async () => { try { ear = await pool.connect(); ear.on('notification', n => { try { const [c, t] = JSON.parse(n.payload ?? '[]'); ears.forEach(f => f(c, t)) } catch { /* not ours */ } }); ear.on('error', () => { ear = null; setTimeout(listen, 1000) }); await ear.query('LISTEN desk') } catch { setTimeout(listen, 2000) } }
  return postgres(pool, () => pool.connect(), { close: async () => { ear?.release(true); await pool.end() }, tell: async (c, t) => { await pool.query('SELECT pg_notify($1, $2)', ['desk', JSON.stringify([c, t])]) }, hear: async f => { ears.push(f); if (!ear) await listen() } })
}
export const openDb = async (): Promise<Db> => (process.env.DATABASE_URL ? connect(process.env.DATABASE_URL) : sqlite(config.db))
