/* An organisation's own sign-in and directory, for its owners. Each step says what to give the other side, and what to bring back. */
import { useCallback, useEffect, useState } from 'react'
import { api, ApiError } from '../lib/auth'
import { feel } from '../lib/feel'
import { ago, Icon } from './bits'
import { CopyField } from './Connect'
import { why } from './signin'
import { toast } from './ui'

interface Setup { domains: { domain: string; verified: boolean; record: string }[]; sso: { kind: 'oidc' | 'saml'; issuer: string; client: string; entry: string } | null; scim: { created: number; used: number | null } | null; give: { redirect: string; acs: string; entity: string; scim: string } }
const SAY: Record<string, string> = { 'bad-domain': 'That isn’t a domain an organisation can own.', 'domain-taken': 'Another organisation has already proved it owns that domain.', 'bad-address': 'That doesn’t look like a web address.', 'bad-certificate': 'That isn’t a certificate. Paste the whole X.509 one, from BEGIN to END.', 'bad-client': 'The client ID is missing.', 'bad-secret': 'The client secret is missing.', 'bad-issuer': 'The identity provider’s name (entity ID) is missing.', 'cannot-reach': 'Desk couldn’t find a sign-in service at that address.', 'still-needed': 'Turn off “Only company sign-in” first, or people would be locked out.', forbidden: 'Only an owner can change this.' }
const oops = (e: unknown) => toast((e instanceof ApiError && SAY[e.code]) || why(e))

export function Company({ id, own }: { id: string; own: boolean }) {
  const [s, set] = useState<Setup | null>(null), [kind, setKind] = useState<'oidc' | 'saml' | null>(null), [f, setF] = useState<Record<string, string>>({}), [d, setD] = useState(''), [tok, setTok] = useState(''), [busy, setBusy] = useState('')
  const load = useCallback(() => void api<Setup>(`orgs/${id}/company`).then(set, () => {}), [id]); useEffect(load, [load]); if (!s) return null
  const run = async (what: string, p: Promise<unknown>) => { setBusy(what); try { await p; load(); return true } catch (e) { oops(e); return false } finally { setBusy('') } }, proved = s.domains.some(x => x.verified), field = (k: string, l: string, ph = '', type = 'text') => <label className="cfield"><span>{l}</span><input className="input" type={type} autoComplete="off" placeholder={ph} value={f[k] ?? ''} onChange={e => setF({ ...f, [k]: e.target.value })} /></label>
  return (
    <section className="sec rules company">
      <h2>Your domains</h2><p className="sub">Prove you own the part after the @. Company sign-in only works for people at domains you’ve proved, so nobody else can use it to pretend to be them.</p>
      {s.domains.map(x => <article key={x.domain} className="conn"><header><b>{x.domain}</b><small>{x.verified ? 'Yours' : 'Not proved yet'}</small>{own && !x.verified && <button className="btn" disabled={busy === x.domain} onClick={() => void run(x.domain, api<{ verified: boolean }>(`orgs/${id}/domains/${x.domain}/check`, 'POST', {}).then(r => { if (r.verified) { feel('success'); toast(`${x.domain} is yours`) } else toast('Not there yet. DNS can take an hour') }))}>{busy === x.domain ? 'Looking…' : 'Check'}</button>}{own && <button className="icon" aria-label={`Remove ${x.domain}`} onClick={() => void run('', api(`orgs/${id}/domains/${x.domain}`, 'DELETE'))}><Icon n="x" s={14} /></button>}</header>{!x.verified && <div className="how"><CopyField label={`Add this TXT record to ${x.domain}`} value={x.record} /></div>}</article>)}
      {own && <form className="org-bar" onSubmit={e => { e.preventDefault(); if (d.trim()) void run('add', api(`orgs/${id}/domains`, 'POST', { domain: d })).then(ok => ok && setD('')) }}><input className="input" placeholder="acme.com" aria-label="Domain" value={d} onChange={e => setD(e.target.value)} /><button className="btn">Add</button></form>}
      <h2>Company sign-in</h2>
      {s.sso ? <article className="conn"><header><b>{s.sso.kind === 'saml' ? 'SAML' : 'OpenID Connect'}</b><small>{s.sso.issuer}</small>{own && <button className="icon" aria-label="Remove company sign-in" onClick={() => void run('', api(`orgs/${id}/sso`, 'DELETE'))}><Icon n="x" s={14} /></button>}</header></article> : <p className="sub">{proved ? 'Okta, Entra, Google Workspace, Keycloak, Authentik, and anything else that speaks OpenID Connect or SAML.' : 'Prove a domain first.'}</p>}
      {own && proved && (kind ? <form className="how" onSubmit={e => { e.preventDefault(); void run('sso', api(`orgs/${id}/sso`, 'POST', { kind, ...f })).then(ok => { if (ok) { setKind(null); setF({}); feel('success'); toast('Company sign-in is on') } }) }}>
        {kind === 'oidc' ? <><CopyField label="Give them this redirect address" value={s.give.redirect} />{field('issuer', 'Issuer', 'https://acme.okta.com')}{field('client', 'Client ID')}{field('secret', 'Client secret', '', 'password')}</> : <><CopyField label="Give them this reply address (ACS)" value={s.give.acs} /><CopyField label="And this entity ID" value={s.give.entity} />{field('issuer', 'Their entity ID')}{field('entry', 'Their sign-in address', 'https://')}<label className="cfield"><span>Their certificate</span><textarea className="input" rows={4} placeholder="-----BEGIN CERTIFICATE-----" value={f.cert ?? ''} onChange={e => setF({ ...f, cert: e.target.value })} /></label></>}
        <div className="row-c start"><button className="btn primary" disabled={busy === 'sso'}>{busy === 'sso' ? 'Checking…' : 'Turn on'}</button><button type="button" className="btn ghost" onClick={() => setKind(null)}>Cancel</button></div></form>
        : <div className="row-c start"><button className="btn" onClick={() => setKind('oidc')}>{s.sso ? 'Replace with ' : ''}OpenID Connect</button><button className="btn" onClick={() => setKind('saml')}>{s.sso ? 'Replace with ' : ''}SAML</button></div>)}
      <h2>Directory</h2><p className="sub">Accounts appear when people join your company and close when they leave, with teams kept in step (SCIM).{s.scim && ` On${s.scim.used ? `, last heard ${ago(s.scim.used)}` : ', not heard from yet'}.`}</p>
      {tok && <div className="how"><CopyField label="Address" value={s.give.scim} /><CopyField label="Token" value={tok} secret /><p>Paste both into your directory’s provisioning settings. The token is only shown now.</p></div>}
      {own && proved && <div className="row-c start"><button className="btn" onClick={() => void run('', api<{ token: string }>(`orgs/${id}/scim`, 'POST', {}).then(r => setTok(r.token)))}>{s.scim ? 'New token' : 'Connect a directory'}</button>{s.scim && <button className="un-link quiet" onClick={() => void run('', api(`orgs/${id}/scim`, 'DELETE').then(() => setTok('')))}>Disconnect</button>}</div>}
    </section>
  )
}
