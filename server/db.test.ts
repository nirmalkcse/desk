import { describe, expect, it } from 'vitest'
import { PGlite, types } from '@electric-sql/pglite'
import { numbered, postgres, sqlite, type Db } from './db'
import { migrate } from './schema'

export const makers: [string, () => Promise<Db>][] = [
  ['SQLite', async () => sqlite(':memory:')],
  ['Postgres', async () => { const p = await PGlite.create({ parsers: { [types.INT8]: Number } }), q = { query: (s: string, v?: unknown[]) => p.query(s, v) as any }; const ears: ((c: string, t: string) => void)[] = []; return postgres(q, async () => q, { close: () => p.close(), tell: async (c, t) => { ears.forEach(f => f(c, t)) }, hear: async f => { ears.push(f) } }) }],
]
it('numbers placeholders, but not the ones inside quotes', () => { expect(numbered("SELECT '?' || ? WHERE a = ? AND b = 'it''s ?'")).toBe("SELECT '?' || $1 WHERE a = $2 AND b = 'it''s ?'") })
describe.each(makers)('%s', (_n, make) => {
  it('builds every step, and running them again changes nothing', async () => {
    const db = await make(); await migrate(db); await migrate(db)
    await db.run('INSERT INTO users (id, email, name, color, pass, created) VALUES (?, ?, ?, ?, ?, ?)', 'u', 'a@b.co', 'Ada', 3, 'x', 1766000000000)
    expect(await db.get('SELECT id, color, created FROM users WHERE email = ?', 'a@b.co')).toEqual({ id: 'u', color: 3, created: 1766000000000 }); await db.close()
  }, 60000)
  it('a transaction is all or nothing, and other work waits for it', async () => {
    const db = await make(); await db.script('CREATE TABLE t (n INTEGER)')
    await expect(db.tx(async q => { await q.run('INSERT INTO t VALUES (?)', 1); throw new Error('no') })).rejects.toThrow('no'); expect((await db.all('SELECT * FROM t')).length).toBe(0)
    if (db.kind === 'sqlite') { const a = db.tx(async q => { await q.run('INSERT INTO t VALUES (?)', 1); await new Promise(r => setTimeout(r, 20)); await q.run('INSERT INTO t VALUES (?)', 2) }), b = db.all('SELECT * FROM t'); await a; expect((await b).length).toBe(2) }
    expect(await db.run('DELETE FROM t')).toBe(db.kind === 'sqlite' ? 2 : 0); await db.close()
  }, 60000)
})
