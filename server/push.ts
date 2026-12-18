/*
 * Web push: a knock that reaches someone when Desk isn't open (docs/design-plan.md, "Knocks").
 * Free: each browser's own push service carries it (Google's for Chrome and Edge, Mozilla's, Apple's). The
 * message is encrypted end to end (RFC 8291, aes128gcm), so that service carries it but can't read it, and
 * the request is signed with this server's own key (VAPID, RFC 8292). Built on Node's crypto: no package.
 * A server admin can turn it off entirely with DESK_PUSH=off.
 */
import crypto from 'node:crypto'
import { importJWK, SignJWT } from 'jose'
import { app, del, get, no, post } from './api'
import { config } from './config'
import { outside } from './outside'
import { slow } from './auth'

export const pushOn = () => process.env.DESK_PUSH !== 'off'
const b64u = (b: Buffer) => b.toString('base64url'), unb64u = (s: string) => Buffer.from(s, 'base64url')

/** This server's signing key pair, made once and kept. */
let keys: { jwk: crypto.JsonWebKey; pub: Buffer } | null = null
async function vapid() {
  if (keys) return keys
  const row = await app.db.get<{ value: string }>("SELECT value FROM server_settings WHERE key = 'vapid'")
  let jwk = row ? JSON.parse(row.value) as crypto.JsonWebKey : null
  if (!jwk) {
    jwk = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' })
    await app.db.run("INSERT INTO server_settings (key, value) VALUES ('vapid', ?) ON CONFLICT (key) DO NOTHING", JSON.stringify(jwk))
    jwk = JSON.parse((await app.db.get<{ value: string }>("SELECT value FROM server_settings WHERE key = 'vapid'"))!.value) // another server may have won
  }
  keys = { jwk: jwk!, pub: Buffer.concat([Buffer.from([4]), unb64u(jwk!.x!), unb64u(jwk!.y!)]) }
  return keys
}

const hmac = (key: Buffer, data: Buffer) => crypto.createHmac('sha256', key).update(data).digest()
/** RFC 8291: one record, encrypted to the browser's key and secret. Pure but for its randomness. */
export function encrypt(plain: Buffer, p256dh: Buffer, auth: Buffer, salt = crypto.randomBytes(16), priv?: Buffer) {
  const mine = crypto.createECDH('prime256v1'); if (priv) mine.setPrivateKey(priv); else mine.generateKeys()
  const asPub = mine.getPublicKey(), shared = mine.computeSecret(p256dh)
  const ikm = hmac(hmac(auth, shared), Buffer.concat([Buffer.from('WebPush: info\0'), p256dh, asPub, Buffer.from([1])]))
  const prk = hmac(salt, ikm)
  const cek = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])])).subarray(0, 16)
  const nonce = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])])).subarray(0, 12)
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce), body = Buffer.concat([c.update(Buffer.concat([plain, Buffer.from([2])])), c.final(), c.getAuthTag()])
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096)
  return Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, body])
}

/** Send a small message to every device someone has asked to be reached on. Gone devices are forgotten. */
export async function push(user: string, msg: { title: string; body: string; tag?: string; url?: string; ring?: boolean; urgent?: boolean }) {
  if (!pushOn()) return 0
  const subs = await app.db.all<{ endpoint: string; p256dh: string; auth: string }>('SELECT endpoint, p256dh, auth FROM push_subs WHERE user_id = ?', user)
  if (!subs.length) return 0
  const k = await vapid(), key = await importJWK({ ...k.jwk, alg: 'ES256' } as never, 'ES256'), plain = Buffer.from(JSON.stringify(msg))
  let sent = 0
  for (const s of subs) {
    try {
      const aud = new URL(s.endpoint).origin
      const jwt = await new SignJWT({}).setProtectedHeader({ alg: 'ES256', typ: 'JWT' }).setAudience(aud).setExpirationTime('12h').setSubject(config.url || 'mailto:desk@localhost').sign(key)
      const r = await outside(s.endpoint, { method: 'POST', ms: 8000, body: encrypt(plain, unb64u(s.p256dh), unb64u(s.auth)), headers: {
        authorization: `vapid t=${jwt}, k=${b64u(k.pub)}`, 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: msg.ring ? '45' : '3600', urgency: msg.urgent ? 'high' : 'normal', ...(msg.tag ? { topic: msg.tag.replace(/[^\w-]/g, '').slice(0, 32) } : {}),
      } })
      if (r.status === 404 || r.status === 410) await app.db.run('DELETE FROM push_subs WHERE endpoint = ?', s.endpoint)
      else if (r.status < 300) sent++
    } catch { /* unreachable now: try again next time */ }
  }
  return sent
}

get('push/key', async () => { if (!pushOn()) return no(404, 'push-off'); return { key: b64u((await vapid()).pub) } })
post('push/subscribe', async a => {
  if (!pushOn()) return no(404, 'push-off'); slow(`push:${a.me.id}`, 20)
  const b = await a.body(), endpoint = String(b.endpoint ?? ''), p256dh = String(b.keys?.p256dh ?? ''), auth = String(b.keys?.auth ?? '')
  if (!/^https:\/\//.test(endpoint) && !process.env.DESK_PRIVATE_HOOKS || endpoint.length > 800 || unb64u(p256dh).length !== 65 || unb64u(auth).length !== 16) no(400, 'bad-subscription')
  await app.db.run('INSERT INTO push_subs (endpoint, user_id, p256dh, auth, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, at = excluded.at', endpoint, a.me.id, p256dh, auth, Date.now())
  return { ok: true }
})
del('push/subscribe', async a => { const b = await a.body().catch(() => ({})); await app.db.run('DELETE FROM push_subs WHERE user_id = ? AND endpoint = ?', a.me.id, String(b.endpoint ?? '')); return { ok: true } })
