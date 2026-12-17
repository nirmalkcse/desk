/*
 * How long things are kept. An organisation can have its drawer emptied after a while, put everything on
 * hold (what people delete is kept aside, and nothing is emptied), and take all of it away in one file.
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { once } from 'node:events'
import { app, no, open, post } from './api'
import { orgRole, settingsOf } from './access'
import { audit } from './audit'
import { redeem, ticket } from './auth'
import { config } from './config'
import { markdown } from './docmd'
import { change } from './hub'
import { log } from './http'
import { readDoc } from './live'
import { needOrg } from './orgs'

/** Empty drawers, once a day, on one server. */
export async function empty(now = Date.now()) {
  const day = new Date(now).toISOString().slice(0, 10); await app.db.run("INSERT INTO desk_meta (key, value) VALUES ('emptied', '') ON CONFLICT (key) DO NOTHING"); if (!await app.db.run("UPDATE desk_meta SET value = ? WHERE key = 'emptied' AND value <> ?", day, day)) return
  for (const o of await app.db.all('SELECT id, settings FROM orgs')) {
    const s = settingsOf(o.settings)
    if (!s.hold) await app.db.run('DELETE FROM held WHERE space_id IN (SELECT id FROM spaces WHERE org_id = ?)', o.id) // the hold is over, so is the reason to keep these
    if (s.hold || !s.keepDays) continue
    const cut = now - s.keepDays * 86400_000; let n = 0
    for (const { id: space } of await app.db.all('SELECT id FROM spaces WHERE org_id = ?', o.id)) {
      const old = (await app.db.all("SELECT id, data FROM space_rows WHERE space_id = ? AND kind = 'cards' AND gone = 0 AND data NOT LIKE '%\"archivedAt\":null%'", space)).map(r => JSON.parse(r.data)).filter(c => c.archivedAt && c.archivedAt < cut); if (!old.length) continue
      const ids = new Set(old.map(c => c.id)), talk = (await app.db.all("SELECT id, data FROM space_rows WHERE space_id = ? AND kind = 'comments' AND gone = 0", space)).filter(r => ids.has(JSON.parse(r.data).card)), all = [...old.map(c => ({ k: 'cards', id: c.id, gone: true })), ...talk.map(t => ({ k: 'comments', id: t.id, gone: true }))]
      for (let i = 0; i < all.length; i += 1500) await change(space, null, `keep-${day}-${i}`, all.slice(i, i + 1500))
      for (const c of old) { await app.db.run('DELETE FROM space_events WHERE space_id = ? AND card_id = ?', space, c.id); for (const f of c.files ?? []) if (await app.db.run('DELETE FROM files WHERE id = ? AND space_id = ?', f.id, space)) fs.rmSync(path.join(config.home, 'files', String(f.id).slice(0, 2), String(f.id)), { force: true }) }
      n += old.length
    }
    if (n) await audit({ ip: '', me: null }, o.id, 'organisation.emptied', o.id, { cards: n, days: s.keepDays })
  }
}
export function startKeeping() { const go = () => void empty().catch(e => log('keeping', (e as Error).message)); setTimeout(go, 120_000).unref(); setInterval(go, 3600_000).unref() }

// ---------- everything, in one file ----------

/** A zip written as it goes, so it never has to fit in memory. */
export class Zip {
  private at = 0; private list: Buffer[] = []; private names = new Set<string>()
  constructor(private out: NodeJS.WritableStream) {}
  private async put(b: Buffer) { this.at += b.length; if (!this.out.write(b)) await once(this.out, 'drain') }
  async add(name: string, from: Buffer | string | NodeJS.ReadableStream) {
    let n = name.replace(/[<>:"|?*\u0000-\u001f]/g, ' ').replace(/(^|\/)\.+(?=\/|$)/g, '$1_').slice(0, 220); for (let i = 2; this.names.has(n.toLowerCase()); i++) n = name.replace(/(\.[^./]+)?$/, ` (${i})$1`); this.names.add(n.toLowerCase())
    const at = this.at, label = Buffer.from(n), d = new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(), head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0808, 6); head.writeUInt16LE(8, 8); head.writeUInt16LE(time, 10); head.writeUInt16LE(date, 12); head.writeUInt16LE(label.length, 26); await this.put(Buffer.concat([head, label]))
    const z = zlib.createDeflateRaw({ level: 6 }); let crc = 0, size = 0, packed = 0
    const feed = (async () => { for await (const c of (typeof from === 'string' || Buffer.isBuffer(from) ? [Buffer.from(from as string)] : from) as AsyncIterable<Buffer>) { crc = zlib.crc32(c, crc); size += c.length; if (!z.write(c)) await once(z, 'drain') } z.end() })(); feed.catch(e => z.destroy(e))
    for await (const c of z) { packed += c.length; await this.put(c) } await feed
    if (size > 0xffffffff || this.at > 0xffffffff) throw new Error('too much for one zip file')
    const tail = Buffer.alloc(16); tail.writeUInt32LE(0x08074b50, 0); tail.writeUInt32LE(crc, 4); tail.writeUInt32LE(packed, 8); tail.writeUInt32LE(size, 12); await this.put(tail)
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0808, 8); c.writeUInt16LE(8, 10); c.writeUInt16LE(time, 12); c.writeUInt16LE(date, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(packed, 20); c.writeUInt32LE(size, 24); c.writeUInt16LE(label.length, 28); c.writeUInt32LE(at, 42); this.list.push(Buffer.concat([c, label]))
  }
  async end() { const at = this.at, all = Buffer.concat(this.list), e = Buffer.alloc(22), n = this.list.length; if (n > 65_535) throw new Error('too many files for one zip'); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(n, 8); e.writeUInt16LE(n, 10); e.writeUInt32LE(all.length, 12); e.writeUInt32LE(at, 16); await this.put(all); await this.put(e) }
}
post('orgs/:id/export', async a => { await needOrg(a, 'owner'); await audit(a, a.params[0], 'organisation.exported', a.params[0]); return { path: `take/${await ticket('export', 10, a.me.id, { org: a.params[0] })}` } })
open.get('take/:ticket', async a => {
  const t = await redeem<{ org: string }>('export', a.params[0]); if (!t) return no(404, 'not-found')
  const id = t.data.org; if (await orgRole(id, t.user!) !== 'owner') return no(404, 'not-found'); const o = await app.db.get('SELECT id, name, created, settings FROM orgs WHERE id = ?', id); if (!o) return no(404, 'not-found'); const J = (v: unknown) => JSON.stringify(v, null, 1), day = new Date().toISOString().slice(0, 10)
  a.res.writeHead(200, { 'content-type': 'application/zip', 'cache-control': 'no-store', 'content-disposition': `attachment; filename="desk-${day}.zip"` })
  try {
    const z = new Zip(a.res)
    await z.add('READ ME.txt', `Everything ${o.name} keeps in Desk, taken on ${day}.\n\norganisation.json  people, teams and rules\naudit.json         the record of who did what\nspaces/<name>/     space.json (every card, comment, goal and decision), history.json, documents as Markdown, and attachments\n\nPasswords and tokens are never included.\n`)
    await z.add('organisation.json', J({ id: o.id, name: o.name, created: o.created, rules: settingsOf(o.settings), people: await app.db.all('SELECT u.id, u.name, u.email, m.role, m.joined FROM org_members m JOIN users u ON u.id = m.user_id WHERE m.org_id = ?', id), teams: await Promise.all((await app.db.all('SELECT id, name FROM teams WHERE org_id = ?', id)).map(async x => ({ ...x, people: (await app.db.all('SELECT user_id FROM team_members WHERE team_id = ?', x.id)).map(p => p.user_id) }))) }))
    await z.add('audit.json', J((await app.db.all('SELECT at, actor, actor_name, action, target, detail, ip FROM audit WHERE org_id = ? ORDER BY id', id)).map(x => ({ ...x, detail: JSON.parse(x.detail) }))))
    for (const s of await app.db.all('SELECT id, name, created, org_role FROM spaces WHERE org_id = ? ORDER BY created', id)) {
      const dir = `spaces/${String(s.name).replace(/[\\/]/g, ' ').slice(0, 60)} (${String(s.id).slice(0, 8)})`, rows = (await app.db.all('SELECT kind, data FROM space_rows WHERE space_id = ? AND gone = 0 ORDER BY kind, id', s.id)).map(r => ({ kind: r.kind as string, data: JSON.parse(r.data) })), by = (k: string) => rows.filter(r => r.kind === k).map(r => r.data)
      await z.add(`${dir}/space.json`, J({ ...by('space')[0], id: s.id, created: s.created, people: await app.db.all('SELECT user_id AS id, role FROM members WHERE space_id = ?', s.id), columns: by('columns'), cards: by('cards'), comments: by('comments'), sprints: by('sprints'), things: by('things') }))
      await z.add(`${dir}/history.json`, J(await app.db.all('SELECT at, kind, card_id AS card, text, by_id AS by FROM space_events WHERE space_id = ? ORDER BY at', s.id)))
      const held = await app.db.all('SELECT kind, at, data FROM held WHERE space_id = ? ORDER BY at', s.id); if (held.length) await z.add(`${dir}/kept on hold.json`, J(held.map(h => ({ kind: h.kind, removed: h.at, data: JSON.parse(h.data) }))))
      for (const d of by('things').filter(x => x.type === 'doc')) { const doc = await readDoc(`doc-${d.id}`); await z.add(`${dir}/documents/${String(d.name || 'Untitled').replace(/[\\/]/g, ' ').slice(0, 80)}.md`, `# ${d.name}\n\n${markdown(doc.getXmlFragment('default'))}\n`); doc.destroy() }
      for (const f of await app.db.all('SELECT id, name FROM files WHERE space_id = ?', s.id)) { const p = path.join(config.home, 'files', f.id.slice(0, 2), f.id); if (fs.existsSync(p)) await z.add(`${dir}/attachments/${String(f.name).replace(/[\\/]/g, ' ')}`, fs.createReadStream(p)) }
    }
    await z.end(); a.res.end()
  } catch (e) { log('export', (e as Error).message); a.res.destroy() } // a broken file is better noticed than trusted
  return undefined
})
