/*
 * An organisation's own sign-in, free for everyone: OpenID Connect or SAML, set up by its admins.
 *
 * An organisation could claim to be anyone, so its word only counts for addresses at domains it has
 * proved it owns (a line in that domain's DNS). Anyone else it sends is turned away, whoever they say
 * they are. That's what stops one company's sign-in opening another company's accounts.
 */
import crypto from 'node:crypto'
import dns from 'node:dns/promises'
import { SAML, ValidateInResponseTo, type CacheProvider } from '@node-saml/node-saml'
import { app, del, get, no, open, post, Reply, type Ask, type User } from './api'
import { audit, auditPerson } from './audit'
import { appUrl, live, redeem, secret, sha, slow, ticket } from './auth'
import { log, readRaw } from './http'
import { needOrg, recheck } from './orgs'
import { outside } from './outside'
import { arrive, more } from './sso'

const DOMAIN = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
/** Shared by everyone, so nobody can own them. */
const PUBLIC = /^(gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|aol|proton|protonmail|pm|gmx|zoho|mail|yandex|qq|163|126|fastmail|hey)\.[a-z.]+$/
/** For a Desk inside a network with no public DNS: whoever runs the server can vouch for domains. */
const trusted = new Set((process.env.DESK_TRUST_DOMAINS ?? '').toLowerCase().split(/[\s,]+/).filter(Boolean))
const at = (email: string) => email.toLowerCase().split('@')[1] ?? ''
export const ownerOf = async (email: string) => (await app.db.get<{ org_id: string }>('SELECT org_id FROM org_domains WHERE domain = ? AND verified IS NOT NULL', at(email)))?.org_id ?? null

// ---------- domains ----------

get('orgs/:id/company', async a => {
  await needOrg(a, 'admin'); const id = a.params[0], s = await app.db.get('SELECT kind, issuer, client, entry, created FROM org_sso WHERE org_id = ?', id), c = await app.db.get('SELECT created, used FROM scim_tokens WHERE org_id = ?', id), base = appUrl(a)
  return {
    domains: (await app.db.all('SELECT domain, token, verified FROM org_domains WHERE org_id = ? ORDER BY domain', id)).map(d => ({ domain: d.domain, verified: !!d.verified, record: `desk-verify=${d.token}` })),
    sso: s ?? null, scim: c ?? null,
    give: { redirect: `${base}/api/auth/sso/org-${id}/back`, acs: `${base}/api/auth/saml/${id}/acs`, entity: `${base}/api/auth/saml/${id}/metadata`, scim: `${base}/scim/v2` },
  }
})
post('orgs/:id/domains', async a => {
  await needOrg(a, 'owner'); const d = String((await a.body()).domain ?? '').trim().toLowerCase().replace(/^@/, ''); if (!DOMAIN.test(d) || PUBLIC.test(d)) return no(400, 'bad-domain')
  const had = await app.db.get('SELECT org_id, verified FROM org_domains WHERE domain = ?', d); if (had?.verified && had.org_id !== a.params[0]) return no(409, 'domain-taken')
  const t = secret(18); if (had) await app.db.run('DELETE FROM org_domains WHERE domain = ? AND verified IS NULL', d) // asking isn't owning: whoever proves it has it
  if (!had?.verified) await app.db.run('INSERT INTO org_domains (domain, org_id, token) VALUES (?, ?, ?)', d, a.params[0], t)
  await audit(a, a.params[0], 'company.domain-added', d); return new Reply(201, { domain: d, record: `desk-verify=${t}` })
})
post('orgs/:id/domains/:domain/check', async a => {
  await needOrg(a, 'owner'); slow(`domain:${a.me.id}`, 20); const [id, d] = a.params, row = await app.db.get('SELECT token FROM org_domains WHERE domain = ? AND org_id = ?', d, id); if (!row) return no(404, 'not-found')
  const said = trusted.has(d) || (await Promise.any([dns.resolveTxt(d), new Promise<never>((_, r) => setTimeout(() => r(new Error('slow')), 6000))]).catch(() => [] as string[][])).some(r => r.join('') === `desk-verify=${row.token}`)
  if (!said) return { verified: false }
  await app.db.run('UPDATE org_domains SET verified = ? WHERE domain = ? AND org_id = ?', Date.now(), d, id); await audit(a, id, 'company.domain-proved', d); return { verified: true }
})
del('orgs/:id/domains/:domain', async a => { await needOrg(a, 'owner'); await app.db.run('DELETE FROM org_domains WHERE domain = ? AND org_id = ?', a.params[1], a.params[0]); await audit(a, a.params[0], 'company.domain-removed', a.params[1]) })

// ---------- setting it up ----------

const pem = (c: string) => { const m = /-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/.exec(c)?.[1] ?? c, x = m.replace(/\s+/g, ''); try { return new crypto.X509Certificate(`-----BEGIN CERTIFICATE-----\n${x.match(/.{1,64}/g)?.join('\n')}\n-----END CERTIFICATE-----`).toString() } catch { return no(400, 'bad-certificate') } }
post('orgs/:id/sso', async a => {
  await needOrg(a, 'owner'); const id = a.params[0], b = await a.body(), s = (v: unknown, n = 2000) => String(v ?? '').trim().slice(0, n), web = (u: string) => { if (!URL.canParse(u) || !/^https?:$/.test(new URL(u).protocol)) no(400, 'bad-address'); return u }
  const was = await app.db.get('SELECT secret FROM org_sso WHERE org_id = ?', id)
  const v = b.kind === 'saml' ? { kind: 'saml', issuer: s(b.issuer) || no(400, 'bad-issuer'), client: '', secret: '', entry: web(s(b.entry)), cert: pem(s(b.cert, 20_000)) } : { kind: 'oidc', issuer: web(s(b.issuer).replace(/\/$/, '').replace(/\/\.well-known\/openid-configuration$/, '')), client: s(b.client, 400) || no(400, 'bad-client'), secret: s(b.secret) || (was?.secret as string) || no(400, 'bad-secret'), entry: '', cert: '' }
  if (v.kind === 'oidc') { try { const r = await outside(`${v.issuer}/.well-known/openid-configuration`); if (r.status !== 200 || !JSON.parse(r.text).authorization_endpoint) throw new Error(`it answered ${r.status}`) } catch (e) { return new Reply(422, { error: 'cannot-reach', why: (e as Error).message.slice(0, 200) }) } }
  await app.db.tx(async q => { await q.run('DELETE FROM org_sso WHERE org_id = ?', id); await q.run('INSERT INTO org_sso (org_id, kind, issuer, client, secret, entry, cert, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, v.kind, v.issuer, v.client, v.secret, v.entry, v.cert, Date.now()) })
  await audit(a, id, 'company.sign-in-set', id, { kind: v.kind, issuer: v.issuer }); return { ok: true }
})
del('orgs/:id/sso', async a => {
  await needOrg(a, 'owner'); const o = await app.db.get('SELECT settings FROM orgs WHERE id = ?', a.params[0]); if (JSON.parse(o!.settings).ssoOnly) no(409, 'still-needed') // or everyone but the owners would be locked out
  await app.db.run('DELETE FROM org_sso WHERE org_id = ?', a.params[0]); await audit(a, a.params[0], 'company.sign-in-removed', a.params[0])
})
/** Which way in belongs to an address. Says only what the sign-in page needs, and only for proved domains. */
open.post('auth/where', async a => { slow(`where:${a.ip}`, 60); const org = await ownerOf(String((await a.body()).email ?? '')), o = org && await app.db.get('SELECT o.name, o.settings, s.kind FROM orgs o JOIN org_sso s ON s.org_id = o.id WHERE o.id = ?', org); return o ? { go: o.kind === 'saml' ? `auth/saml/${org}` : `auth/sso/org-${org}`, name: o.name, only: !!JSON.parse(o.settings).ssoOnly } : {} })

more.find = async id => {
  const org = /^org-(o[0-9a-f]{18})$/.exec(id)?.[1], s = org && await app.db.get("SELECT s.*, o.name FROM org_sso s JOIN orgs o ON o.id = s.org_id WHERE s.org_id = ? AND s.kind = 'oidc'", org)
  return s ? { id, name: s.name, issuer: s.issuer, client: s.client, secret: s.secret, org: org! } : null
}
/** Someone the organisation vouches for. In, and a member, if the address is one it owns. */
export async function companyArrive(a: Pick<Ask, 'ip'>, org: string, subject: string, email: string, name: string): Promise<User | string> {
  if (await ownerOf(email) !== org) return 'wrong-domain'
  const u = await arrive(a, `org-${org}`, subject, { email: email.toLowerCase(), checked: true, name }); if (typeof u === 'string') return u
  if (at(u.email) !== at(email) && await ownerOf(u.email) !== org) return 'wrong-domain'
  const r = await app.db.get('SELECT role FROM org_members WHERE org_id = ? AND user_id = ?', org, u.id)
  if (!r) { await app.db.run("INSERT INTO org_members (org_id, user_id, role, joined) VALUES (?, ?, 'member', ?) ON CONFLICT (org_id, user_id) DO NOTHING", org, u.id, Date.now()); await audit({ ip: a.ip, me: u }, org, 'people.joined', u.id, { via: 'company sign-in' }); await recheck(org, u.id) }
  return u
}
more.arrive = companyArrive

// ---------- SAML ----------

/** Which questions we've asked, so an answer nobody asked for, or an old one sent again, is refused. */
const asked: CacheProvider = {
  saveAsync: async (k, v) => { await app.db.run("INSERT INTO one_time (hash, kind, data, expires) VALUES (?, 'saml', ?, ?) ON CONFLICT (hash) DO NOTHING", sha(`saml:${k}`), JSON.stringify(v), Date.now() + 15 * 60_000); return { value: v, createdAt: Date.now() } },
  getAsync: async k => { const r = await app.db.get("SELECT data FROM one_time WHERE hash = ? AND kind = 'saml' AND expires > ?", sha(`saml:${k}`), Date.now()); return r ? JSON.parse(r.data) : null },
  removeAsync: async k => (k && await app.db.run("DELETE FROM one_time WHERE hash = ? AND kind = 'saml'", sha(`saml:${k}`)) ? k : null),
}
async function samlFor(a: Ask, org: string) {
  const s = await app.db.get("SELECT * FROM org_sso WHERE org_id = ? AND kind = 'saml'", org); if (!s) return no(404, 'not-found'); const base = appUrl(a)
  return new SAML({ idpCert: s.cert, issuer: `${base}/api/auth/saml/${org}/metadata`, callbackUrl: `${base}/api/auth/saml/${org}/acs`, entryPoint: s.entry, idpIssuer: s.issuer, audience: `${base}/api/auth/saml/${org}/metadata`, wantAssertionsSigned: true, wantAuthnResponseSigned: false, signatureAlgorithm: 'sha256', identifierFormat: null, disableRequestedAuthnContext: true, validateInResponseTo: ValidateInResponseTo.always, requestIdExpirationPeriodMs: 15 * 60_000, cacheProvider: asked, acceptedClockSkewMs: 60_000, maxAssertionAgeMs: 10 * 60_000 })
}
open.get('auth/saml/:id', async a => {
  slow(`sso:${a.ip}`, 300); const org = a.params[0], s = await samlFor(a, org), state = await ticket('saml-go', 15, null, { org })
  a.res.writeHead(302, { location: await s.getAuthorizeUrlAsync(state, undefined, {}), 'cache-control': 'no-store', 'set-cookie': `desk_saml=${sha(state).slice(0, 24)}; Path=/api/auth/saml; HttpOnly; SameSite=Lax; Max-Age=900${appUrl(a).startsWith('https') ? '; Secure' : ''}` }); a.res.end(); return undefined
})
open.get('auth/saml/:id/metadata', async a => { const org = a.params[0], base = appUrl(a); if (!/^o[0-9a-f]{18}$/.test(org)) return no(404, 'not-found'); a.res.writeHead(200, { 'content-type': 'application/samlmetadata+xml' }); a.res.end(`<?xml version="1.0"?><EntityDescriptor xmlns="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${base}/api/auth/saml/${org}/metadata"><SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol"><NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</NameIDFormat><AssertionConsumerService index="1" isDefault="true" Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${base}/api/auth/saml/${org}/acs"/></SPSSODescriptor></EntityDescriptor>`); return undefined })
open.post('auth/saml/:id/acs', async a => {
  slow(`sso:${a.ip}`, 300); const org = a.params[0], go = (to: string) => { a.res.writeHead(303, { location: to, 'cache-control': 'no-store' }); a.res.end(); return undefined }
  try {
    const f = new URLSearchParams((await readRaw(a.req, 1_000_000)).toString('utf8')), s = await samlFor(a, org), state = f.get('RelayState') ?? '', t = await redeem<{ org: string }>('saml-go', state); if (!t || t.data.org !== org) return go(`${appUrl(a)}/#signin-failed-expired`)
    const { profile: p } = await s.validatePostResponseAsync({ SAMLResponse: f.get('SAMLResponse') ?? '' }); if (!p?.nameID) throw new Error('no name')
    const x = p as unknown as Record<string, unknown>, first = (...k: string[]) => { for (const n of k) { const v = x[n]; if (typeof v === 'string' && v.trim()) return v.trim() } return '' }
    const email = first('email', 'mail', 'urn:oid:0.9.2342.19200300.100.1.3', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress', 'emailAddress') || (p.nameID.includes('@') ? p.nameID : ''), name = first('displayName', 'name', 'http://schemas.microsoft.com/identity/claims/displayname', 'urn:oid:2.16.840.1.113730.3.1.241') || [first('firstName', 'givenName', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname', 'urn:oid:2.5.4.42'), first('lastName', 'sn', 'surname', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname', 'urn:oid:2.5.4.4')].filter(Boolean).join(' ')
    const u = await companyArrive(a, org, p.nameID, email, name); if (typeof u === 'string') return go(`${appUrl(a)}/#signin-failed-${u}`)
    // This came from another site, so browsers hold back our cookie. One step later they don't, and we can tell it's the browser that asked.
    return go(`${appUrl(a)}/api/auth/saml/${org}/in?t=${await ticket('saml-in', 2, u.id, { state: sha(state).slice(0, 24) })}`)
  } catch (e) { log('SAML sign-in', org, (e as Error).message); return go(`${appUrl(a)}/#signin-failed-problem`) }
})
open.get('auth/saml/:id/in', async a => {
  slow(`sso:${a.ip}`, 300); const t = await redeem<{ state: string }>('saml-in', a.q('t')), same = t && new RegExp(`(^|; )desk_saml=${t.data.state}(;|$)`).test(a.req.headers.cookie ?? ''), u = same && await app.db.get<User>('SELECT id, email, name, color FROM users WHERE id = ?', t.user!)
  const org = await app.db.get('SELECT name FROM orgs WHERE id = ?', a.params[0]); if (u) await auditPerson({ ip: a.ip, me: u }, 'sign-in', { via: org?.name })
  a.res.writeHead(302, { location: `${appUrl(a)}/#${u ? `signed-${await ticket('in', 2, u.id, { via: org?.name ?? 'company sign-in' })}` : 'signin-failed-expired'}`, 'cache-control': 'no-store', 'set-cookie': 'desk_saml=; Path=/api/auth/saml; Max-Age=0' }); a.res.end(); return undefined
})

// ---------- accounts made and closed by the company's directory ----------

post('orgs/:id/scim', async a => { await needOrg(a, 'owner'); const t = `scim_${secret(30)}`, id = a.params[0]; await app.db.run('DELETE FROM scim_tokens WHERE org_id = ?', id); await app.db.run('INSERT INTO scim_tokens (org_id, hash, created) VALUES (?, ?, ?)', id, sha(t), Date.now()); await audit(a, id, 'company.directory-on', id); return new Reply(201, { token: t }) })
del('orgs/:id/scim', async a => { await needOrg(a, 'owner'); await app.db.run('DELETE FROM scim_tokens WHERE org_id = ?', a.params[0]); await audit(a, a.params[0], 'company.directory-off', a.params[0]) })
/** Closed: signed out everywhere at once, and can't come back until opened again. What they made stays. */
export async function setOff(user: string, off: boolean) { await app.db.run('UPDATE users SET off_at = ? WHERE id = ?', off ? Date.now() : null, user); if (off) { await app.db.run('DELETE FROM sessions WHERE user_id = ?', user); live.dropUser(user) } }
