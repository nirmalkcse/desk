// Everything that joins Desk to other tools: the API, webhooks, GitHub and GitLab, calendars, rules, and AI helpers.
import crypto from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
vi.hoisted(() => { process.env.DESK_PRIVATE_HOOKS = 'on' }) // this test's own receiver is on this machine
import { makers } from './db.test'
import { serve } from './testing'
import { keyFrom } from './hub'
import { isPrivate } from './outside'
import { keysIn, linked, newsIn } from './git'
import { happenings } from './calendars'
import { hourly } from './rules'
import { sign, work } from './hooks'
import { differs, put } from '../src/lib/rows'

describe('parts of a thing', () => {
  it('two people editing one thing both keep what they did', () => {
    const was = { id: 't', type: 'meet', data: { qs: { a: { text: 'A' } }, said: {}, at: 1 } }, ann = { ...was, data: { ...was.data, said: { 'a:ann': { text: 'yes' } } } }, ben = { ...was, data: { ...was.data, said: { 'a:ben': { text: 'no' } }, at: 2 } }
    const x = put(put(was, differs('things', was, ann)!), differs('things', was, ben)!) as any; expect(x.data).toEqual({ qs: { a: { text: 'A' } }, said: { 'a:ann': { text: 'yes' }, 'a:ben': { text: 'no' } }, at: 2 })
    expect((put(x, differs('things', x, { ...x, data: { ...x.data, said: {} } })!) as any).data.said).toEqual({})
  })
  it('can’t be used to reach outside the data', () => { expect(Object.keys(differs('things', { data: {} }, { data: JSON.parse('{"__proto__x":1,"ok":2}') })!)).toEqual(['data']); expect(({} as any).x).toBeUndefined() })
})
it('short keys from names', () => { expect(['Apollo', 'Case Comp Team', '42', 'été 2026', 'R&D'].map(keyFrom)).toEqual(['APO', 'CCT', 'DESK', 'ETE', 'RD']) })
it('knows a private address when it sees one', () => { for (const a of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '100.64.0.1']) expect(isPrivate(a), a).toBe(true); for (const a of ['8.8.8.8', '140.82.112.3', '2606:4700::1111', '172.32.0.1']) expect(isPrivate(a), a).toBe(false) })
describe('reading GitHub and GitLab', () => {
  it('finds keys in branches, titles and words that close', () => {
    expect(keysIn('apo-12-dark-mode fixes APO-7, not XAPO-9, APO-3x or UTF-8', 'APO')).toEqual([12, 7])
    const n = newsIn('github', 'pull_request', { action: 'opened', repository: { full_name: 'o/r' }, pull_request: { number: 5, title: 'Dark mode', body: 'Closes APO-2 and APO-3. See also APO-9', head: { ref: 'apo-12-dark' }, html_url: 'https://github.com/o/r/pull/5', state: 'open', user: { login: 'ada' } } }, 'APO')[0]
    expect(n.now).toBe('opened'); expect(n.moves.sort()).toEqual([12, 2, 3]); expect(n.about).toContain(9); expect(n.link).toMatchObject({ kind: 'pr', state: 'open', id: 'o/r#5' })
    expect(newsIn('github', 'pull_request', { action: 'closed', pull_request: { number: 5, title: 'APO-1', head: {}, state: 'closed', merged: false } }, 'APO')[0]).toMatchObject({ now: null, link: { state: 'closed' } })
    expect(newsIn('gitlab', '', { object_kind: 'merge_request', project: { path_with_namespace: 'g/p' }, user: { username: 'b' }, object_attributes: { iid: 3, title: 'APO-4 x', url: 'https://gitlab.com/g/p/-/merge_requests/3', state: 'merged', action: 'merge' } }, 'APO')[0]).toMatchObject({ now: 'merged', moves: [4] })
  })
  it('keeps the newest of each, and doesn’t grow for ever', () => { let l: any[] = []; for (let i = 0; i < 90; i++) l = linked(l, { id: `c${i}`, kind: 'commit', title: '', url: '', state: '', by: '', at: i }); expect(l.length).toBeLessThanOrEqual(20); expect(l.at(-1).id).toBe('c89'); expect(linked(l, { ...l[3], state: 'x' }).filter(x => x.id === l[3].id)).toHaveLength(1) })
})
it('reads calendars, repeats and all, but won’t count every second', () => {
  const day = 86400_000, at = Date.UTC(2026, 5, 1), file = (r: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:a\r\nDTSTART:20260601T090000Z\r\nDTEND:20260601T093000Z\r\nSUMMARY:Stand-up\r\n${r}END:VEVENT\r\nBEGIN:VEVENT\r\nUID:b\r\nDTSTART;VALUE=DATE:20260603\r\nDTEND;VALUE=DATE:20260605\r\nSUMMARY:Away\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`
  const x = happenings(file('RRULE:FREQ=DAILY;COUNT=5\r\n'), at, at + 30 * day); expect(x.filter(e => e.title === 'Stand-up')).toHaveLength(5); expect(x.find(e => e.title === 'Away')).toMatchObject({ day: '2026-06-03', last: '2026-06-04' })
  const t = Date.now(); expect(happenings(file('RRULE:FREQ=SECONDLY\r\n'), at, at + 300 * day)).toHaveLength(1); expect(Date.now() - t).toBeLessThan(500)
})

describe.each(makers)('connected, on %s', (_n, open) => {
  let s: Awaited<ReturnType<typeof serve>>, ann: any, ben: any, live: any, tok = '', ro = '', heard: { path: string; h: http.IncomingHttpHeaders; body: string }[] = [], answer = 200, calFile = ''
  const space = 'space-one', get = async (path: string, t = tok, method = 'GET', body?: unknown) => { const r = await fetch(`http://localhost:${s.port}/api/v1/${path}`, { method, headers: { authorization: `Bearer ${t}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json() as any } }
  const sink = http.createServer((q, r) => { let b = ''; q.on('data', c => { b += c }); q.on('end', () => { if (q.method === 'GET') { r.writeHead(200, { 'content-type': 'text/calendar' }); return r.end(calFile) } heard.push({ path: q.url!, h: q.headers, body: b }); r.writeHead(answer); r.end('ok') }) }); let at = ''
  const push = async (changes: object[], events: object[] = []) => { const op = crypto.randomUUID(); live.say({ t: 'push', space, op, changes, events }); return live.until((m: any) => m.op === op) }, now = async (id: string) => (await get(`cards/${id}`)).body, settle = () => new Promise(r => setTimeout(r, 150))
  beforeAll(async () => {
    await new Promise<void>(r => sink.listen(0, r)); at = `http://localhost:${(sink.address() as AddressInfo).port}`
    s = await serve(await open()); ann = await s.join('Ann'); ben = await s.join('Ben'); await s.call('POST', 'spaces', { id: space, name: 'Apollo' }, ann.token); const inv = await s.call('POST', `spaces/${space}/invites`, { role: 'editor' }, ann.token); await s.call('POST', 'invites/accept', { token: inv.body.token }, ben.token)
    live = await s.connect(ann.token); live.say({ t: 'open', space, seq: 0 }); await live.until((m: any) => m.ready)
    await push([{ k: 'space', id: space, set: { name: 'Apollo', color: 1 } }, ...['To do', 'In review', 'Done'].map((n, i) => ({ k: 'columns', id: `c${i}`, set: { id: `c${i}`, spaceId: space, name: n, order: i, done: i === 2 } }))])
    tok = (await s.call('POST', 'me/keys', { name: 'Script', write: true }, ann.token)).body.token; ro = (await s.call('POST', 'me/keys', { name: 'Look', spaces: [space] }, ann.token)).body.token
  }, 60_000)
  afterAll(async () => { live.ws.close(); await s.close(); sink.close() })

  it('every card gets a number, once, and the API knows it by its key', async () => {
    const a = await get(`spaces/${space}/cards`, tok, 'POST', { title: 'Dark mode', priority: 'high', due: '2027-01-02' }); expect(a.status).toBe(201); expect(a.body).toMatchObject({ key: 'APO-1', number: 1, priority: 'high', column: { name: 'To do' } })
    expect(await live.until((m: any) => m.t === 'ops' && m.changes.some((c: any) => c.set?.title === 'Dark mode' && c.set.n === 1))).toBeTruthy()
    await push([{ k: 'cards', id: 'mine', set: { id: 'mine', spaceId: space, columnId: 'c0', title: 'Mine', notes: '', due: null, time: null, labels: [], checklist: [], order: 1, createdAt: 1, updatedAt: 1, doneAt: null, archivedAt: null, n: 999 } }]); expect((await now('APO-2')).title).toBe('Mine')
    await push([{ k: 'cards', id: 'mine', set: { n: 1 } }]); expect((await now('mine')).number).toBe(2) // nobody renumbers a card
    await push([{ k: 'cards', id: 'mine', gone: true }]); await push([{ k: 'cards', id: 'mine', set: { id: 'mine', spaceId: space, columnId: 'c0', title: 'Mine', notes: '', labels: [], checklist: [], order: 1, createdAt: 1, updatedAt: 1, n: 2 } }]); expect((await now('mine')).number).toBe(2) // put back, it keeps it
  })
  it('changes cards, and says what’s wrong when something is', async () => {
    const r = await get('cards/apo-1', tok, 'PATCH', { column: 'done', assignee: ben.id }); expect(r.body).toMatchObject({ done: true, column: { name: 'Done' }, assignee: ben.id }); expect((await get('cards/APO-1', tok, 'PATCH', { column: 'Nowhere' })).body.error).toBe('bad-column'); expect((await get('cards/APO-1', tok, 'PATCH', { assignee: 'x' })).body.error).toBe('bad-assignee'); expect((await get('cards/APO-1', tok, 'PATCH', { due: 'soon' })).status).toBe(400)
    expect((await get('cards/APO-1', tok, 'POST', {})).status).toBe(404); expect((await get('cards/APO-1/comments', tok, 'POST', { text: 'From a script' })).status).toBe(201); expect((await now('APO-1')).comments[0]).toMatchObject({ text: 'From a script', by: { name: 'Ann' } })
  })
  it('a token does only what it may, and stops when it’s removed', async () => {
    expect((await get(`spaces/${space}/cards`, ro)).status).toBe(200); expect((await get('cards/APO-1', ro, 'PATCH', { title: 'x' })).body.error).toBe('read-only-token'); await s.call('POST', 'spaces', { id: 'space-two', name: 'Secret' }, ann.token); expect((await get('spaces/space-two', ro)).status).toBe(404); expect((await get('spaces/space-two')).status).toBe(200); expect((await get('spaces', ro)).body.spaces).toHaveLength(1)
    const bt = (await s.call('POST', 'me/keys', { name: 'B', write: true }, ben.token)).body.token; expect((await get('spaces/space-two', bt)).status).toBe(404); expect((await get('spaces', 'desk_nonsense')).status).toBe(401); expect((await s.call('GET', 'me', undefined, tok)).status).toBe(401) // it isn't a sign-in
    const list = (await s.call('GET', 'me/keys', undefined, ben.token)).body; expect(JSON.stringify(list)).not.toContain(bt); await s.call('DELETE', `me/keys/${list[0].id}`, undefined, ben.token); expect((await get('spaces', bt)).status).toBe(401)
  })
  it('gives long lists a page at a time, missing none', async () => { for (let i = 0; i < 25; i++) await get(`spaces/${space}/cards`, tok, 'POST', { title: `Card ${i}` }); const seen = new Set<string>(); let c = ''; for (let i = 0; i < 20; i++) { const r = await get(`spaces/${space}/cards?limit=10${c && `&cursor=${c}`}`); r.body.cards.forEach((x: any) => seen.add(x.id)); if (!(c = r.body.next)) break } expect(seen.size).toBe(27); expect((await get('openapi.json')).body.paths['/cards/{card}'].patch).toBeTruthy() })

  it('tells other tools, signed, and tries again when they don’t answer', async () => {
    const h = (await s.call('POST', `spaces/${space}/hooks`, { kind: 'json', url: `${at}/json`, events: ['card.finished', 'card.created'] }, ann.token)).body; await s.call('POST', `spaces/${space}/hooks`, { kind: 'slack', url: `${at}/slack`, events: ['card.finished'] }, ann.token); expect((await s.call('POST', `spaces/${space}/hooks`, { kind: 'json', url: `${at}/x`, events: ['card.created'] }, ben.token)).status).toBe(403)
    heard = []; answer = 500; const c = (await get(`spaces/${space}/cards`, tok, 'POST', { title: 'Ship <it>' })).body; await settle(); await work(); expect(heard).toHaveLength(1); answer = 200; await work(); expect(heard).toHaveLength(1) // not yet: it waits longer each time
    const { app } = await import('./api'); await app.db.run('UPDATE deliveries SET next_at = 0 WHERE done IS NULL'); await work(); expect(heard).toHaveLength(2)
    const m = heard[1], t = /t=(\d+)/.exec(String(m.h['desk-signature']))![1]; expect(m.h['desk-signature']).toBe(sign(h.secret, Number(t), m.body)); expect(heard[0].h['desk-delivery']).toBe(m.h['desk-delivery']); expect(JSON.parse(m.body)).toMatchObject({ event: 'card.created', card: { title: 'Ship <it>' }, by: { name: 'Ann' } })
    heard = []; await get(`cards/${c.id}`, tok, 'PATCH', { done: true }); await settle(); await work(); expect(heard.map(x => x.path).sort()).toEqual(['/json', '/slack']); expect(JSON.parse(heard.find(x => x.path === '/slack')!.body).text).toContain('Ann finished “Ship &lt;it&gt;”'); expect(JSON.stringify((await s.call('GET', `spaces/${space}/hooks`, undefined, ann.token)).body)).not.toContain(h.secret)
  })
  it('a pull request shows on its card, moves it, and finishes it. Only if it’s really from GitHub', async () => {
    const g = (await s.call('POST', `spaces/${space}/code`, { kind: 'github' }, ann.token)).body, send = async (event: string, b: object, key = g.secret) => { const t = JSON.stringify(b); return (await fetch(`http://localhost:${s.port}/api/in/${g.id}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-github-delivery': crypto.randomUUID(), 'x-hub-signature-256': 'sha256=' + crypto.createHmac('sha256', key).update(t).digest('hex') }, body: t })).status }
    const pr = (action: string, merged = false) => ({ action, repository: { full_name: 'o/r' }, pull_request: { number: 8, title: 'Mine, done properly', head: { ref: 'apo-2-mine' }, html_url: 'https://github.com/o/r/pull/8', state: merged ? 'closed' : 'open', merged, user: { login: 'ben' } } })
    expect(await send('pull_request', pr('opened'), 'wrong')).toBe(401); expect((await now('APO-2')).links).toEqual([]); expect(await send('pull_request', pr('opened'))).toBe(200); expect(await now('APO-2')).toMatchObject({ column: { name: 'In review' }, links: [{ kind: 'pr', state: 'open', url: 'https://github.com/o/r/pull/8' }] })
    await send('push', { ref: 'refs/heads/main', repository: { full_name: 'o/r', html_url: 'https://github.com/o/r' }, commits: [{ id: 'abc', message: 'Tidy APO-2', url: 'https://github.com/o/r/commit/abc', author: { username: 'ben' } }] }); await send('pull_request', pr('closed', true)); const c = await now('APO-2'); expect(c).toMatchObject({ done: true, column: { name: 'Done' } }); expect(c.links).toHaveLength(2); expect(c.links.find((l: any) => l.kind === 'pr').state).toBe('merged')
  })
  it('calendars can follow your dates, until you take the address back', async () => {
    await get('cards/APO-3', tok, 'PATCH', { due: '2027-03-04', assignee: ann.id, title: 'Déjeuner, with; odd \\ signs '.repeat(5) }); const f = (await s.call('POST', 'me/feeds', {}, ann.token)).body.path, read = async (p: string) => { const r = await fetch(`http://localhost:${s.port}/api/${p}`); return { status: r.status, text: await r.text() } }, r = await read(f)
    expect(r.text).toContain('DTSTART;VALUE=DATE:20270304'); expect(r.text.split('\r\n').every(l => Buffer.byteLength(l) <= 75)).toBe(true); expect(happenings(r.text, 0, 4e12)[0].title).toBe('Déjeuner, with; odd \\ signs '.repeat(5).trim().slice(0, 300)); await s.call('POST', 'me/feeds', {}, ann.token); expect((await read(f)).status).toBe(404)
    const d = new Date(Date.now() + 86400_000).toISOString().slice(0, 10).replace(/-/g, ''); calFile = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:q\r\nDTSTART:${d}T100000Z\r\nDTEND:${d}T110000Z\r\nSUMMARY:Dentist\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`
    expect((await s.call('POST', 'me/calendars', { name: 'Home', url: `${at}/cal.ics` }, ann.token)).status).toBe(201); expect((await s.call('GET', 'me/calendars', undefined, ann.token)).body[0].events[0].title).toBe('Dentist'); expect((await s.call('GET', 'me/calendars', undefined, ben.token)).body).toEqual([]); calFile = '<html>'; expect((await s.call('POST', 'me/calendars', { url: `${at}/no` }, ann.token)).status).toBe(422)
  })
  it('rules do what they say, and never chase each other', async () => {
    const rule = (id: string, data: object) => ({ k: 'things', id, set: { id, spaceId: space, type: 'rule', name: '', order: 0, createdAt: 1, updatedAt: 1, by: ann.id, data: { on: true, ...data } } })
    await push([rule('r1', { recipe: 'move-give', column: 'c1', person: ben.id }), rule('r2', { recipe: 'free-move', to: 'c1' }), rule('r3', { recipe: 'late-urgent', days: 2 }), rule('r4', { recipe: 'move-due', column: 'c1', days: 3 })]); const mk = async (title: string, x = {}) => (await get(`spaces/${space}/cards`, tok, 'POST', { title, ...x })).body
    const a = await mk('First'), b = await mk('Second', { waitsFor: [a.id] }), late = await mk('Late', { due: '2020-01-01' }); await get(`cards/${a.id}`, tok, 'PATCH', { done: true }); await settle(); const x = await now(b.id); expect(x.column.name).toBe('In review'); expect(x.assignee).toBeNull() // moved by a rule, so the other rules stay quiet
    await get(`cards/${late.id}`, tok, 'PATCH', { column: 'In review' }); await settle(); expect((await now(late.id)).assignee).toBe(ben.id); expect((await s.call('GET', 'notices', undefined, ben.token)).body.list.some((n: any) => n.kind === 'assigned' && n.text === 'Late')).toBe(true); await hourly(); expect((await now(late.id)).priority).toBe('urgent')
  })
  it('AI helpers read what you can, and only ever draw on tracing paper', async () => {
    const link = async (t: string) => { const c = new Client({ name: 'claude', title: 'Claude', version: '1' } as any); await c.connect(new StreamableHTTPClientTransport(new URL(`http://localhost:${s.port}/mcp`), { requestInit: { headers: { authorization: `Bearer ${t}` } } })); return c }, text = (r: any) => JSON.parse(r.content[0].text)
    const c = await link(tok), tools = (await c.listTools()).tools.map(t => t.name); expect(tools).toContain('sketch_plan'); expect((await (await link(ro)).listTools()).tools.map(t => t.name)).not.toContain('sketch_plan'); await expect(link('desk_no')).rejects.toThrow()
    const sp = text(await c.callTool({ name: 'open_space', arguments: { space } })); expect(sp.columns[0].name).toBe('To do'); const before = await now('APO-3')
    const r = text(await c.callTool({ name: 'sketch_plan', arguments: { space, name: 'Calmer week', why: 'Two things land on the same day.', changes: [{ card: 'APO-3', column: 'In review', due: '2027-04-01' }], new_cards: [{ title: 'Ask the client' }] } })); expect(r).toMatchObject({ drawn: true, changes: 1, new_cards: 1 }); expect(await now('APO-3')).toEqual(before)
    const sheet = (await live.until((m: any) => m.t === 'ops' && m.changes.some((x: any) => x.set?.type === 'sheet'))).changes[0].set; expect(sheet.data).toMatchObject({ from: 'Claude', why: 'Two things land on the same day.' }); expect(Object.values(sheet.data.added)[0]).toMatchObject({ title: 'Ask the client', columnId: 'c0' })
    const bad: any = await c.callTool({ name: 'read_card', arguments: { card: 'NOPE-1' } }); expect(bad.isError).toBe(true); expect((await fetch(`http://localhost:${s.port}/mcp`, { method: 'POST', headers: { origin: 'https://evil.example', authorization: `Bearer ${tok}` }, body: '{}' })).status).toBe(403); await c.close()
  })
}, 90_000)
