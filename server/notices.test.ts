import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { makers } from './db.test'
import { serve } from './testing'
import { mentioned } from './notices'
it('finds who’s meant by @, and nobody else', () => { const P = [{ id: '1', name: 'Ann Lee' }, { id: '2', name: 'Anna' }, { id: '3', name: 'Bo' }]; expect(mentioned('hi @Ann Lee and @bo, see a@bob.com', P)).toEqual(['1', '3']); expect(mentioned('@Anna?', P)).toEqual(['2']); expect(mentioned('@Anne', P)).toEqual([]) })
describe.each(makers)('the calm inbox, on %s', (_n, make) => {
  let s: Awaited<ReturnType<typeof serve>>, ada: any, ben: any, eve: any
  const inbox = async (u: any) => (await s.call('GET', 'notices', undefined, u.token)).body, wait = (ms: number) => new Promise(r => setTimeout(r, ms))
  beforeAll(async () => { s = await serve(await make()); [ada, ben, eve] = [await s.join('Ada'), await s.join('Ben'), await s.join('Eve')]; await s.call('POST', 'spaces', { id: 'calm-space', name: 'C' }, ada.token); const i = await s.call('POST', 'spaces/calm-space/invites', { role: 'editor' }, ada.token); await s.call('POST', 'invites/accept', { token: i.body.token }, ben.token) }, 60000)
  afterAll(() => s.close())
  const push = async (u: any, changes: any[]) => { const c = await s.connect(u.token); await c.until(m => m.t === 'hi'); c.say({ t: 'open', space: 'calm-space', seq: 0 }); await c.until(m => m.ready); const op = 'p' + Math.random(); c.say({ t: 'push', space: 'calm-space', op, changes }); await c.until(m => m.op === op); await wait(60); c.ws.close() }
  it('tells you what’s for you, and nothing else', async () => {
    await push(ada, [{ k: 'cards', id: 'k', set: { id: 'k', spaceId: 'calm-space', title: 'Deck', assignee: ben.id } }]); await push(ada, [{ k: 'cards', id: 'k', set: { title: 'Final deck', due: '2026-12-20' } }])
    expect((await inbox(ben)).list.map((n: any) => [n.kind, n.by.name, n.text])).toEqual([['assigned', 'Ada', 'Deck']]); expect((await inbox(ada)).list).toEqual([])
    await push(ben, [{ k: 'comments', id: 'c1', set: { id: 'c1', card: 'k', text: 'Done by noon @Ada' } }]); await push(ada, [{ k: 'comments', id: 'c2', set: { id: 'c2', card: 'k', text: 'Thanks' } }]); expect((await inbox(ada)).list.map((n: any) => n.kind)).toEqual(['mention']); expect((await inbox(ben)).list.map((n: any) => n.kind)).toEqual(['reply', 'assigned'])
  })
  it('waits for your break, then arrives; knocking doesn’t wait; and nobody’s told you’re busy', async () => {
    await s.call('POST', 'me/focus', { ends: Date.now() + 25 * 60_000 }, ben.token); const before = (await inbox(ben)).list.length
    expect((await s.call('POST', 'slips', { to: ben.id, text: 'When you can' }, ada.token)).body).toEqual({ arrives: 'break' }); expect(await inbox(ben)).toMatchObject({ waiting: 1 }); expect((await inbox(ben)).list.length).toBe(before)
    await s.call('POST', 'slips', { to: ben.id, text: 'The site is down', urgent: true }, ada.token); expect((await inbox(ben)).list[0].kind).toBe('knock')
    await s.call('POST', 'me/focus', { ends: 0 }, ben.token); expect((await inbox(ben)).list[0].text).toBe('When you can'); expect((await inbox(ben)).waiting).toBe(0)
  })
  it('strangers can’t reach you, and knocking runs out', async () => {
    expect((await s.call('POST', 'slips', { to: ben.id, text: 'hi' }, eve.token)).status).toBe(404); let last = 0; for (let i = 0; i < 6; i++) last = (await s.call('POST', 'slips', { to: ben.id, text: 'x', urgent: true }, ada.token)).status; expect(last).toBe(429)
  })
  it('a full desk shows you only what you asked for yourself', async () => {
    await s.call('PATCH', 'me/room', { limit: 2 }, ben.token); await push(ada, [{ k: 'cards', id: 'a1', set: { id: 'a1', spaceId: 'calm-space', title: 'Mine', assignee: ben.id, askedBy: ada.id } }, { k: 'cards', id: 'b1', set: { id: 'b1', spaceId: 'calm-space', title: 'His own', assignee: ben.id, askedBy: ben.id } }])
    expect((await s.call('GET', `spaces/calm-space/room/${ben.id}`, undefined, ada.token)).body).toEqual({ full: true, yours: [{ space: 'calm-space', id: 'a1', title: 'Mine', due: null }] }); expect((await s.call('GET', `spaces/calm-space/room/${ben.id}`, undefined, eve.token)).status).toBe(404)
  })
}, 90000)
