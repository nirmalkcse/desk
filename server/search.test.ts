import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { makers } from './db.test'
import { serve } from './testing'
import { words } from './search'
it('nothing typed can become a command', () => { expect(words('drop" OR title:x* -- (café) ')).toEqual(['drop', 'or', 'title', 'x', 'café']) })
describe.each(makers)('search and files, on %s', (_n, make) => {
  let s: Awaited<ReturnType<typeof serve>>, ada: any, eve: any
  beforeAll(async () => {
    s = await serve(await make()); [ada, eve] = [await s.join('Ada'), await s.join('Eve')]
    for (const [u, id, title, notes] of [[ada, 'ada-space', 'Migrate the billing database', 'The vendor confirmed the maintenance window for Tuesday'], [eve, 'eve-space', 'Billing secrets of Eve', 'nothing to see']]) { await s.call('POST', 'spaces', { id, name: id }, u.token); const c = await s.connect(u.token); await c.until(m => m.t === 'hi'); c.say({ t: 'open', space: id, seq: 0 }); await c.until(m => m.ready); c.say({ t: 'push', space: id, op: 'x', changes: [{ k: 'cards', id: 'k-' + id, set: { id: 'k-' + id, spaceId: id, title, notes } }, { k: 'comments', id: 'c-' + id, set: { card: 'k-' + id, text: 'Remember the invoices export' } }] }); await c.until(m => m.op === 'x'); await new Promise(r => setTimeout(r, 80)); c.ws.close() }
  }, 60000)
  afterAll(() => s.close())
  const find = async (u: any, q: string) => (await s.call('GET', `search?q=${encodeURIComponent(q)}`, undefined, u.token)).body as any[]
  it('finds by the start of words, in titles, notes and comments, only in your own spaces', async () => {
    expect((await find(ada, 'bill')).map(r => r.id)).toEqual(['k-ada-space']); expect((await find(ada, 'tues mainten'))[0].snip).toContain('⟦maintenance⟧'); expect((await find(ada, 'invoices')).map(r => [r.kind, r.card])).toEqual([['comment', 'k-ada-space']]); expect(await find(ada, 'secrets')).toEqual([]); expect(await find(ada, '"; DROP TABLE finder; --')).toEqual([]); expect((await find(eve, 'billing')).map(r => r.space)).toEqual(['eve-space'])
  })
  it('files go only to people in the space, and are never run', async () => {
    const up = await fetch(`http://localhost:${s.port}/api/spaces/ada-space/files?name=${encodeURIComponent('../../evil<.html')}`, { method: 'POST', headers: { authorization: `Bearer ${ada.token}`, 'content-type': 'text/html' }, body: '<script>alert(1)</script>' }), f = await up.json() as any; expect(up.status).toBe(201); expect(f.name).not.toContain('/')
    const got = await fetch(`http://localhost:${s.port}/api/files/${f.id}`, { headers: { authorization: `Bearer ${ada.token}` } }); expect(await got.text()).toContain('alert'); expect(got.headers.get('content-type')).toBe('application/octet-stream'); expect(got.headers.get('content-disposition')).toMatch(/^attachment/); expect(got.headers.get('content-security-policy')).toContain('sandbox')
    expect((await s.call('GET', `files/${f.id}`, undefined, eve.token)).status).toBe(404); expect((await fetch(`http://localhost:${s.port}/api/files/${f.id}`)).status).toBe(401); expect((await s.call('DELETE', `files/${f.id}`, undefined, eve.token)).status).toBe(404); expect((await s.call('GET', 'files/..%2F..%2Fdesk.db', undefined, ada.token)).status).toBe(404)
    expect((await s.call('DELETE', `files/${f.id}`, undefined, ada.token)).status).toBe(200)
  })
}, 90000)
