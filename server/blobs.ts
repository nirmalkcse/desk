/*
 * Bytes that must outlive the machine: profile photos and attachments. On Postgres (several servers, or a host
 * whose disk is wiped on every restart, like Render's free tier) they live in the database, as live documents do;
 * otherwise they're files in the data folder, so a backup has them.
 */
import fs from 'node:fs'
import path from 'node:path'
import { app } from './api'
// The table is made by migration 14 (schema.ts), on every database; only Postgres puts anything in it.

export const blobsInDb = () => app.db?.kind === 'postgres'

/** `key` names it in the database; `file` is where it lives on disk otherwise. */
export async function putBlob(key: string, file: string, data: Buffer) {
  if (blobsInDb()) { await app.db.run('INSERT INTO blobs (key, data) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET data = excluded.data', key, data.toString('base64')); return }
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, data)
}
export async function getBlob(key: string, file: string): Promise<Buffer | null> {
  if (blobsInDb()) { const r = await app.db.get<{ data: string }>('SELECT data FROM blobs WHERE key = ?', key); return r ? Buffer.from(r.data, 'base64') : null }
  return fs.existsSync(file) ? fs.readFileSync(file) : null
}
export async function delBlob(key: string, file: string) {
  if (blobsInDb()) { await app.db.run('DELETE FROM blobs WHERE key = ?', key); return }
  fs.rmSync(file, { force: true })
}
