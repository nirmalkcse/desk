/*
 * Attachments. Kept in the data folder beside everything else (so a backup has them), and only handed to
 * people who can open the space they're in. Browsers are told never to run them, whatever they are.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import { app, del, get, no, post, Reply } from './api'
import { config } from './config'
import { slow } from './auth'
import { need, orgOf } from './spaces'
import { settingsOf } from './access'

const DIR = path.join(config.home, 'files'), MAX = Number(process.env.DESK_MAX_FILE_MB ?? 50) * 1024 * 1024
const at = (id: string) => path.join(DIR, id.slice(0, 2), id), ID = /^[\w-]{8,60}$/
const SHOW = /^(image\/(png|jpeg|gif|webp|avif)|video\/(mp4|webm)|audio\/|application\/pdf$)/

post('spaces/:id/files', async a => {
  const space = a.params[0]; await need(space, a.me.id, 'editor'); slow(`file:${a.me.id}`, 120)
  const id = ID.test(a.q('id')) ? a.q('id') : crypto.randomUUID(), name = a.q('name').replace(/[\\/\0-\x1f]/g, ' ').trim().slice(0, 200) || 'File', type = /^[\w.+-]+\/[\w.+-]+$/.test(a.req.headers['content-type'] ?? '') ? a.req.headers['content-type']! : 'application/octet-stream'
  if (await app.db.get('SELECT 1 AS x FROM files WHERE id = ?', id)) no(409, 'taken')
  fs.mkdirSync(path.dirname(at(id)), { recursive: true }); const tmp = at(id) + '.part', hash = crypto.createHash('sha256'); let size = 0
  try { await pipeline(a.req, new Transform({ transform(c, _e, cb) { size += c.length; if (size > MAX) return cb(Object.assign(new Error('big'), { big: true })); hash.update(c); cb(null, c) } }), fs.createWriteStream(tmp)) } catch (e) { fs.rmSync(tmp, { force: true }); if ((e as { big?: boolean }).big) return no(413, 'too-large'); throw e }
  fs.renameSync(tmp, at(id)); await app.db.run('INSERT INTO files (id, space_id, name, size, type, hash, by_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, space, name, size, type, hash.digest('hex'), a.me.id, Date.now())
  return new Reply(201, { id, name, size, type })
})
get('files/:id', async a => {
  const f = ID.test(a.params[0]) ? await app.db.get('SELECT * FROM files WHERE id = ?', a.params[0]) : null; if (!f) return no(404, 'not-found')
  await need(f.space_id, a.me.id, 'viewer'); if (!fs.existsSync(at(f.id))) return no(404, 'not-found')
  a.res.writeHead(200, { 'content-type': SHOW.test(f.type) ? f.type : 'application/octet-stream', 'content-length': f.size, 'content-disposition': `${SHOW.test(f.type) ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'content-security-policy': "default-src 'none'; sandbox", 'cache-control': 'private, max-age=86400' })
  await pipeline(fs.createReadStream(at(f.id)), a.res).catch(() => {}); return undefined
})
del('files/:id', async a => {
  const f = await app.db.get('SELECT space_id FROM files WHERE id = ?', a.params[0]); if (!f) return no(404, 'not-found')
  await need(f.space_id, a.me.id, 'editor'); const org = await orgOf(f.space_id); if (org && settingsOf((await app.db.get('SELECT settings FROM orgs WHERE id = ?', org))?.settings).hold) no(409, 'on-hold')
  await app.db.run('DELETE FROM files WHERE id = ?', a.params[0]); fs.rmSync(at(a.params[0]), { force: true }); return { ok: true }
})
/** Files whose space is gone. Checked once a day. */
export async function sweep() { if (!fs.existsSync(DIR)) return; for (const d of fs.readdirSync(DIR)) for (const f of fs.readdirSync(path.join(DIR, d))) { const p = path.join(DIR, d, f); if (Date.now() - fs.statSync(p).mtimeMs > 86400_000 && !await app.db.get('SELECT 1 AS x FROM files WHERE id = ?', f)) fs.rmSync(p, { force: true }) } }
