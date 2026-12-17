/*
 * Nightly backups, in data/backups/<date>. A backup is complete or it isn't there: it's made in a
 * temporary folder, checked, then renamed. `npm run backup` makes one now; `npm run restore <date>`
 * puts one back (with the server stopped), keeping what it replaces.
 */
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { config } from './config'
import { log } from './http'

const stamp = (d = new Date()) => d.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-')
export const listBackups = () => (fs.existsSync(config.backups) ? fs.readdirSync(config.backups).filter(n => /^\d{8}-\d{4}$/.test(n)).sort() : [])

export function backup(now = new Date()): string {
  const name = stamp(now), tmp = path.join(config.backups, `.${name}`), to = path.join(config.backups, name)
  fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(path.join(tmp, 'rooms'), { recursive: true })
  if (fs.existsSync(config.db) && !process.env.DATABASE_URL) { // Postgres has its own tools for this: see the README
    const db = new DatabaseSync(config.db)
    try { db.exec(`VACUUM INTO '${path.join(tmp, 'desk.db').replace(/'/g, "''")}'`) } finally { db.close() }
    const copy = new DatabaseSync(path.join(tmp, 'desk.db'), { readOnly: true })
    try { const r = copy.prepare('PRAGMA integrity_check').get() as { integrity_check: string }; if (r.integrity_check !== 'ok') throw new Error(`backup failed its check: ${r.integrity_check}`) } finally { copy.close() }
  }
  // Logs before files: if one is folded meanwhile, its file is copied after and has everything.
  for (const f of (fs.existsSync(config.rooms) ? fs.readdirSync(config.rooms) : []).sort((a, b) => Number(b.endsWith('.log')) - Number(a.endsWith('.log')))) if (/\.(bin|log)$/.test(f)) try { fs.copyFileSync(path.join(config.rooms, f), path.join(tmp, 'rooms', f)) } catch { /* folded away this moment: its .bin has it */ }
  const files = path.join(config.home, 'files'); if (fs.existsSync(files)) fs.cpSync(files, path.join(tmp, 'files'), { recursive: true })
  fs.rmSync(to, { recursive: true, force: true }); fs.renameSync(tmp, to)
  const all = listBackups(); for (const old of all.slice(0, Math.max(0, all.length - Math.max(1, config.keepBackups)))) fs.rmSync(path.join(config.backups, old), { recursive: true, force: true })
  return to
}
export function restore(name: string): string {
  const from = path.join(config.backups, name)
  if (!/^\d{8}-\d{4}$/.test(name) || !fs.existsSync(from)) throw new Error(`No backup called ${name}. There are: ${listBackups().join(', ') || 'none'}`)
  if (fs.existsSync(config.db)) { const db = new DatabaseSync(config.db); try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)') } finally { db.close() } }
  const aside = path.join(config.backups, `replaced-${stamp()}`); fs.mkdirSync(aside, { recursive: true })
  for (const [src, dst] of [[path.join(from, 'desk.db'), config.db], [path.join(from, 'rooms'), config.rooms], [path.join(from, 'files'), path.join(config.home, 'files')]] as const) {
    if (fs.existsSync(dst)) fs.renameSync(dst, path.join(aside, path.basename(dst)))
    if (dst === config.db) for (const x of ['-wal', '-shm']) fs.rmSync(dst + x, { force: true })
    if (fs.existsSync(src)) fs.cpSync(src, dst, { recursive: true })
  }
  return aside
}
/** Every night at three, and once soon after starting if the last one is over a day old. */
export function nightly(before: () => Promise<void>) {
  if (config.keepBackups <= 0) return
  const go = async () => { try { await before(); log('backup', backup()) } catch (e) { log('backup failed', (e as Error).message) } }
  const last = listBackups().at(-1), old = !last || Date.now() - fs.statSync(path.join(config.backups, last)).mtimeMs > 86400_000
  if (old) setTimeout(go, 60_000).unref()
  const next = () => { const d = new Date(); d.setHours(27, 0, 0, 0); setTimeout(() => { void go(); next() }, Math.min(2 ** 31 - 1, (d.getTime() - Date.now()) % 86400_000 || 86400_000)).unref() }
  next()
}
