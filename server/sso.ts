/*
 * Signing in with someone else's account: Google, Microsoft, or any company that speaks OpenID
 * Connect (Okta, Entra, Keycloak, Authentik and most others). Set up in config.ts.
 *
 * An email address only counts if the provider says it has checked it. If an unconfirmed Desk account
 * already uses that address, whoever made it loses their way in: the real owner has just arrived.
 */
import crypto from 'node:crypto'
import { createLocalJWKSet, createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
import { app, no, open, type Ask, type User } from './api'
import { config, type Oidc } from './config'
import { log } from './http'
import { outside } from './outside'
import { auditPerson } from './audit'
import { appUrl, live, mayJoin, newSession, redeem, slow, ticket, welcome } from './auth'

interface Found { authorization_endpoint: string; token_endpoint: string; jwks_uri: string; issuer: string; keys: JWTVerifyGetKey }
const found = new Map<string, Promise<Found>>()
/** Addresses an organisation gave us are called with care: never anything inside our own network. */
const ask = async (p: Oidc & { org?: string }, url: string, o: { method?: string; headers?: Record<string, string>; body?: string } = {}) => { if (p.org) { const r = await outside(url, o); return { ok: r.status === 200, status: r.status, json: async () => JSON.parse(r.text) } } return fetch(url, { ...o, signal: AbortSignal.timeout(10_000) }) }
export function discover(p: Oidc & { org?: string }): Promise<Found> {
  if (p.org) return ask(p, `${p.issuer}/.well-known/openid-configuration`).then(async r => { if (!r.ok) throw new Error(`discovery ${r.status}`); const d = await r.json() as Found; return { ...d, keys: createLocalJWKSet(await (await ask(p, d.jwks_uri)).json()) } })
  let f = found.get(p.issuer)
  if (!f) { found.set(p.issuer, f = fetch(`${p.issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(8000) }).then(async r => { if (!r.ok) throw new Error(`discovery ${r.status}`); const d = await r.json() as Found; return { ...d, keys: createRemoteJWKSet(new URL(d.jwks_uri)) } })); f.catch(() => found.delete(p.issuer)) }
  return f
}
const b64 = (b: Buffer) => b.toString('base64url')
const back = (a: Ask, p: Oidc) => `${appUrl(a)}/api/auth/sso/${p.id}/back`
/** Other places providers come from: an organisation's own (added in Phase 5). */
export const more = { find: async (_id: string): Promise<Oidc & { org?: string } | null> => null, arrive: async (_a: Pick<Ask, 'ip'>, _org: string, _subject: string, _email: string, _name: string): Promise<User | string> => 'problem' }
const provider = async (id: string): Promise<Oidc & { org?: string }> => config.oidc.find(p => p.id === id) ?? await more.find(id) ?? no(404, 'not-found')

open.get('auth/sso/:id', async a => {
  slow(`sso:${a.ip}`, 300)
  const p = await provider(a.params[0]), d = await discover(p), verifier = b64(crypto.randomBytes(32)), nonce = b64(crypto.randomBytes(16))
  const state = await ticket('sso', 15, null, { p: p.id, verifier, nonce, then: a.q('then').slice(0, 200) })
  const u = new URL(d.authorization_endpoint)
  for (const [k, v] of Object.entries({ client_id: p.client, redirect_uri: back(a, p), response_type: 'code', scope: 'openid email profile', state, nonce, code_challenge: b64(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256' })) u.searchParams.set(k, v)
  // The same browser must come back: a cookie ties the answer to whoever asked.
  a.res.writeHead(302, { location: u.href, 'set-cookie': `desk_sso=${state.slice(0, 16)}; Path=/api/auth/sso; HttpOnly; SameSite=Lax; Max-Age=900${appUrl(a).startsWith('https') ? '; Secure' : ''}`, 'cache-control': 'no-store' }); a.res.end()
  return undefined
})
open.get('auth/sso/:id/back', async a => {
  slow(`sso:${a.ip}`, 300)
  const go = (to: string) => { a.res.writeHead(302, { location: `${appUrl(a)}/#${to}`, 'cache-control': 'no-store', 'set-cookie': 'desk_sso=; Path=/api/auth/sso; Max-Age=0' }); a.res.end(); return undefined }
  try {
    const state = a.q('state'), t = await redeem<{ p: string; verifier: string; nonce: string; then: string }>('sso', state)
    if (!t || t.data.p !== a.params[0] || !new RegExp(`(^|; )desk_sso=${state.slice(0, 16).replace(/[^\w-]/g, '')}(;|$)`).test(a.req.headers.cookie ?? '')) return go('signin-failed-expired')
    if (a.q('error')) return go('signin-failed-cancelled')
    const p = await provider(a.params[0]), d = await discover(p)
    const r = await ask(p, d.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: new URLSearchParams({ grant_type: 'authorization_code', code: a.q('code'), redirect_uri: back(a, p), client_id: p.client, client_secret: p.secret, code_verifier: t.data.verifier }).toString() })
    if (!r.ok) throw new Error(`token ${r.status}`)
    const { payload } = await jwtVerify((await r.json() as { id_token: string }).id_token, d.keys, { audience: p.client, clockTolerance: 60 })
    if (payload.iss !== d.issuer.replace('{tenantid}', String(payload.tid)) || payload.nonce !== t.data.nonce || !payload.sub) throw new Error('not for us')
    // Microsoft lets people write their own email address, so it only counts where the tenant has checked the domain.
    const checked = /login\.microsoftonline\.com/.test(p.issuer) ? payload.xms_edov === true || payload.xms_edov === '1' : payload.email_verified === true || payload.email_verified === 'true'
    const u = p.org ? await more.arrive(a, p.org, String(payload.sub), String(payload.email ?? payload.preferred_username ?? '').toLowerCase(), String(payload.name ?? '')) : await arrive(a, p.id, String(payload.sub), { email: String(payload.email ?? '').toLowerCase(), checked, name: String(payload.name ?? payload.preferred_username ?? '') })
    if (typeof u === 'string') return go(`signin-failed-${u}`)
    await auditPerson({ ip: a.ip, me: u }, 'sign-in', { via: p.name })
    return go(`signed-${await ticket('in', 2, u.id, { via: p.name })}`)
  } catch (e) { log('sign-in with', a.params[0], (e as Error).message); return go('signin-failed-problem') }
})
/** The real owner of an address has arrived. Whoever made an account with it before, without ever proving it was theirs, loses every way in. */
export async function reclaim(id: string) {
  await app.db.run("UPDATE users SET pass = 'none', totp = NULL, codes = NULL WHERE id = ?", id)
  for (const t of ['sessions', 'passkeys', 'identities', 'api_keys', 'feeds']) await app.db.run(`DELETE FROM ${t} WHERE user_id = ?`, id)
  await app.db.run('DELETE FROM one_time WHERE user_id = ?', id); live.dropUser(id)
}
/** Who this is in Desk: someone we know, someone whose address matches, or someone new. Says why if it can't be. */
export async function arrive(a: Pick<Ask, 'ip'>, via: string, subject: string, who: { email: string; checked: boolean; name: string }): Promise<User | string> {
  const get = (id: string) => app.db.get<User & { off_at: number | null }>('SELECT id, email, name, color, off_at FROM users WHERE id = ?', id)
  const known = await app.db.get<{ user_id: string }>('SELECT user_id FROM identities WHERE provider = ? AND subject = ?', via, subject)
  if (known) { const u = await get(known.user_id); return !u || u.off_at ? 'off' : u }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(who.email)) return 'no-email'
  const had = await app.db.get('SELECT id, verified, off_at FROM users WHERE email = ?', who.email)
  if (had?.off_at) return 'off'
  if (had && !who.checked) return 'use-password'
  let id = had?.id as string | undefined
  if (had && !had.verified) await reclaim(had.id)
  if (!id) {
    if (!await mayJoin(who.email) && !await app.db.get('SELECT 1 AS x FROM org_invites WHERE email = ? AND expires > ?', who.email, Date.now()) && !via.startsWith('org-')) return 'invite-only'
    id = crypto.randomUUID(); await app.db.run("INSERT INTO users (id, email, name, color, pass, created) VALUES (?, ?, ?, ?, 'none', ?)", id, who.email, who.name.trim().slice(0, 40) || who.email.split('@')[0], crypto.randomInt(8), Date.now())
  }
  if (who.checked) await app.db.run('UPDATE users SET verified = COALESCE(verified, ?) WHERE id = ?', Date.now(), id)
  await app.db.run('INSERT INTO identities (provider, subject, user_id, created) VALUES (?, ?, ?, ?)', via, subject, id, Date.now()); await auditPerson({ ip: a.ip, me: (await get(id))! }, 'sign-in.linked', { via })
  return (await get(id))!
}
/** Swap the short-lived ticket from the address bar for a real session. */
open.post('auth/exchange', async a => {
  slow(`login:${a.ip}`, 60)
  const t = await redeem<{ via: string }>('in', (await a.body()).ticket); if (!t?.user) return no(401, 'start-again')
  const u = await app.db.get<User>('SELECT id, email, name, color FROM users WHERE id = ?', t.user)
  return welcome(u!, await newSession(u!.id, a, t.data.via))
})
