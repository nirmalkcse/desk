// Knocks: invites that ring, held for focus and quiet hours, and a push that only the person's own browser can read.
import crypto from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
vi.hoisted(() => { process.env.DESK_PRIVATE_HOOKS = 'on' })
import { makers } from './db.test'
import { serve } from './testing'
import { app } from './api'
import { quietUntil } from './notices'
import { encrypt } from './push'

/** What a browser does with a push: undo RFC 8291 with its own key and secret. */
function decrypt(body: Buffer, ua: crypto.ECDH, auth: Buffer) {
  const salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), data = body.subarray(21 + idlen), uaPub = ua.getPublicKey()
  const h = (k: Buffer, d: Buffer) => crypto.createHmac('sha256', k).update(d).digest()
  const ikm = h(h(auth, ua.computeSecret(asPub)), Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub, Buffer.from([1])])), prk = h(salt, ikm)
  const cek = h(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16), nonce = h(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12)
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(data.subarray(-16))
  const plain = Buffer.concat([d.update(data.subarray(0, -16)), d.final()])
  return plain.subarray(0, plain.lastIndexOf(2)).toString()
}

describe('quiet hours', () => {
  const at = (h: number, m = 0) => Date.UTC(2026, 11, 18, h, m)
  it('hold until they end, across midnight, in the person’s own time zone', () => {
    const k = { quiet: { from: '22:00', to: '07:00' }, tz: 0 }
    expect(quietUntil(k, at(23))).toBe(at(23) + 8 * 3600_000)
    expect(quietUntil(k, at(6, 30))).toBe(at(7))
    expect(quietUntil(k, at(12))).toBe(0)
    expect(quietUntil({ quiet: { from: '22:00', to: '07:00' }, tz: -330 }, at(17))).toBeGreaterThan(0) // 22:30 in India
    expect(quietUntil({}, at(23))).toBe(0)
  })
})

describe('push encryption', () => {
  it('can only be read with the browser’s own key and secret', () => {
    const ua = crypto.createECDH('prime256v1'); ua.generateKeys(); const auth = crypto.randomBytes(16)
    const box = encrypt(Buffer.from('{"title":"Ada is calling you"}'), ua.getPublicKey(), auth)
    expect(decrypt(box, ua, auth)).toBe('{"title":"Ada is calling you"}')
    expect(() => decrypt(box, ua, crypto.randomBytes(16))).toThrow()
    expect(box.readUInt32BE(16)).toBe(4096)
  })
})

describe.each(makers)('knocks, on %s', (_n, make) => {
  let s: Awaited<ReturnType<typeof serve>>, ada: any, ben: any, cy: any, svc: http.Server, got: { headers: http.IncomingHttpHeaders; body: Buffer }[] = [], answer = 201, svcUrl = ''
  beforeAll(async () => {
    s = await serve(await make()); ada = await s.join('Ada'); ben = await s.join('Ben'); cy = await s.join('Cy')
    const org = (await s.call('POST', 'orgs', { name: 'Acme' }, ada.token)).body.id
    await app.db.run("INSERT INTO org_members (org_id, user_id, role, joined) VALUES (?, ?, 'member', ?)", org, ben.id, Date.now())
    svc = http.createServer((q, r) => { const parts: Buffer[] = []; q.on('data', c => parts.push(c)); q.on('end', () => { got.push({ headers: q.headers, body: Buffer.concat(parts) }); r.writeHead(answer); r.end() }) })
    await new Promise<void>(r => svc.listen(0, r)); svcUrl = `http://localhost:${(svc.address() as AddressInfo).port}/push/ben`
  })
  afterAll(async () => { svc.close(); await s.close() })
  const invite = (t = ada.token, to = ben.id) => s.call('POST', 'invites', { to, room: 'rplanning123', name: 'Planning' }, t)

  it('rings for someone you share something with, live, and never for a stranger', async () => {
    const live = await s.connect(ben.token)
    expect((await invite()).body.rings).toBe(true)
    const m = await live.until(x => x.t === 'notice' && x.kind === 'invite')
    expect(m).toMatchObject({ ring: true, loud: true, by: 'Ada', text: 'Planning', ref: 'rplanning123' })
    live.ws.close()
    expect((await s.call('GET', 'me/people', undefined, ada.token)).body.map((p: any) => p.name)).toEqual(['Ben'])
    expect((await s.call('GET', 'me/people', undefined, cy.token)).body).toEqual([])
    expect((await invite(cy.token)).status).toBe(404)
    expect((await s.call('POST', 'invites', { to: ben.id, room: 'priv-abc.def', name: 'x' }, ada.token)).status).toBe(400)
  })

  it('waits while they focus, unless they want calls to ring; and waits through quiet hours', async () => {
    await s.call('POST', 'me/focus', { ends: Date.now() + 3600_000 }, ben.token)
    expect((await invite()).body.rings).toBe(false)
    await s.call('PATCH', 'me/knocks', { ring: true }, ben.token)
    expect((await invite()).body.rings).toBe(true)
    await s.call('POST', 'me/focus', { ends: 0 }, ben.token)
    const now = new Date(), hh = (d: Date) => `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
    await s.call('PATCH', 'me/knocks', { ring: true, tz: 0, quiet: { from: hh(new Date(now.getTime() - 3600_000)), to: hh(new Date(now.getTime() + 3600_000)) } }, ben.token)
    expect((await invite()).body.rings).toBe(false)
    expect((await s.call('PATCH', 'me/knocks', { quiet: { from: '25:00', to: '07:00' } }, ben.token)).body.quiet).toBeNull()
  })

  it('a muted space still files its notices, but quietly; and mutes survive other settings', async () => {
    await s.call('PATCH', 'me/knocks', { quiet: null, ring: false, mute: { space: 'sp1', until: 0 } }, ben.token)
    await s.call('PATCH', 'me/knocks', { ring: true }, ben.token)
    expect((await s.call('GET', 'me/knocks', undefined, ben.token)).body.muted).toEqual({ sp1: 0 })
    await s.call('PATCH', 'me/knocks', { mute: { space: 'sp1', until: null } }, ben.token)
    expect((await s.call('GET', 'me/knocks', undefined, ben.token)).body.muted).toEqual({})
  })

  it('“Not now” reaches the caller at once', async () => {
    await s.call('PATCH', 'me/knocks', {}, ben.token); await invite()
    const n = (await s.call('GET', 'notices', undefined, ben.token)).body.list.find((x: any) => x.kind === 'invite')
    expect((await s.call('POST', `invites/${n.id}/answer`, { text: 'In 5 minutes' }, ben.token)).status).toBe(200)
    expect((await s.call('GET', 'notices', undefined, ada.token)).body.list.some((x: any) => x.kind === 'slip' && /In 5 minutes/.test(x.text))).toBe(true)
  })

  it('reaches a closed browser through its push service, signed, readable only by that browser; and forgets gone ones', async () => {
    const ua = crypto.createECDH('prime256v1'); ua.generateKeys(); const auth = crypto.randomBytes(16)
    const key = (await s.call('GET', 'push/key', undefined, ben.token)).body.key
    expect(Buffer.from(key, 'base64url').length).toBe(65)
    expect((await s.call('POST', 'push/subscribe', { endpoint: svcUrl, keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } }, ben.token)).status).toBe(200)
    got = []; await invite()
    for (let i = 0; i < 50 && !got.length; i++) await new Promise(r => setTimeout(r, 40))
    expect(got.length).toBe(1)
    expect(got[0].headers['content-encoding']).toBe('aes128gcm'); expect(got[0].headers.urgency).toBe('high')
    expect(got[0].headers.authorization).toMatch(new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${key}$`))
    const msg = JSON.parse(decrypt(got[0].body, ua, auth)); expect(msg).toMatchObject({ title: 'Ada is calling you', body: 'Into Planning', url: '#room-rplanning123', ring: true })
    answer = 410; got = []; await invite(); for (let i = 0; i < 50 && !got.length; i++) await new Promise(r => setTimeout(r, 40)); await new Promise(r => setTimeout(r, 100))
    expect(await app.db.get('SELECT 1 AS x FROM push_subs WHERE user_id = ?', ben.id)).toBeFalsy()
  })
})
