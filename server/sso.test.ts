import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey } from 'jose'
import { sqlite } from './db'
import { serve } from './testing'
import { config } from './config'
import { app } from './api'

describe('signing in with a company account', () => {
  let s: Awaited<ReturnType<typeof serve>>, idp: http.Server, at = '', key: CryptoKey, claims: Record<string, unknown> = {}, seen: URLSearchParams, wrongNonce = false
  beforeAll(async () => {
    const k = await generateKeyPair('RS256'); key = k.privateKey; const jwk = { ...await exportJWK(k.publicKey), kid: '1', alg: 'RS256' }; let nonce = ''
    idp = http.createServer((q, r) => { void (async () => {
      const u = new URL(q.url!, at), send = (v: unknown) => { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(v)) }
      if (u.pathname.endsWith('openid-configuration')) return send({ issuer: at, authorization_endpoint: `${at}/auth`, token_endpoint: `${at}/token`, jwks_uri: `${at}/keys` })
      if (u.pathname === '/keys') return send({ keys: [jwk] })
      if (u.pathname === '/auth') { nonce = u.searchParams.get('nonce')!; return send({}) }
      let b = ''; for await (const c of q) b += c; seen = new URLSearchParams(b)
      send({ id_token: await new SignJWT({ nonce: wrongNonce ? 'x' : nonce, ...claims }).setProtectedHeader({ alg: 'RS256', kid: '1' }).setIssuer(at).setAudience('desk').setExpirationTime('5m').sign(key) })
    })() }); await new Promise<void>(r => idp.listen(0, r)); at = `http://localhost:${(idp.address() as AddressInfo).port}`
    config.oidc.push({ id: 'company', name: 'Acme', issuer: at, client: 'desk', secret: 's3' }); s = await serve(sqlite(':memory:'))
  })
  afterAll(async () => { idp.close(); config.oidc.length = 0; await s.close() })
  const go = async (opt: { cookie?: boolean } = {}) => {
    const a = await fetch(`http://localhost:${s.port}/api/auth/sso/company`, { redirect: 'manual' }), to = new URL(a.headers.get('location')!); await fetch(to)
    const b = await fetch(`http://localhost:${s.port}/api/auth/sso/company/back?code=c&state=${to.searchParams.get('state')}`, { redirect: 'manual', headers: opt.cookie === false ? {} : { cookie: a.headers.get('set-cookie')!.split(';')[0] } })
    return b.headers.get('location')!.split('#')[1]
  }
  const enter = async (h: string) => (await s.call('POST', 'auth/exchange', { ticket: h.slice(7) })).body
  it('makes an account the first time and finds it the next', async () => {
    claims = { sub: 'u1', email: 'ann@acme.com', email_verified: true, name: 'Ann' }; const h = await go(), one = await enter(h); expect(one.user).toMatchObject({ name: 'Ann', email: 'ann@acme.com' }); expect(seen.get('code_verifier')).toBeTruthy()
    expect((await s.call('POST', 'auth/exchange', { ticket: h.slice(7) })).status).toBe(401); claims = { ...claims, email: 'ann.new@acme.com' }; expect((await enter(await go())).user.id).toBe(one.user.id)
  })
  it('an address the provider hasn’t checked opens nobody’s account', async () => {
    await s.call('POST', 'auth/signup', { name: 'Bo', email: 'bo@acme.com', password: 'a long password' }); claims = { sub: 'evil', email: 'bo@acme.com', email_verified: false }; expect(await go()).toBe('signin-failed-use-password')
  })
  it('someone who grabbed your address beforehand is shut out when you arrive', async () => {
    const thief = (await s.call('POST', 'auth/signup', { name: 'Thief', email: 'cy@acme.com', password: 'a long password' })).body.token; claims = { sub: 'cy', email: 'cy@acme.com', email_verified: true, name: 'Cy' }
    expect((await enter(await go())).user.email).toBe('cy@acme.com'); expect((await s.call('GET', 'me', undefined, thief)).status).toBe(401); expect((await s.call('POST', 'auth/login', { email: 'cy@acme.com', password: 'a long password' })).status).toBe(401)
  })
  it('refuses answers meant for another browser, replayed, or not asked for', async () => { claims = { sub: 'u1', email: 'ann@acme.com', email_verified: true }; expect(await go({ cookie: false })).toBe('signin-failed-expired'); wrongNonce = true; expect(await go()).toBe('signin-failed-problem'); wrongNonce = false })
  it('people who were switched off stay out', async () => { await app.db.run("UPDATE users SET off_at = 1 WHERE email = 'ann@acme.com'"); expect(await go()).toBe('signin-failed-off') })
}, 60000)
