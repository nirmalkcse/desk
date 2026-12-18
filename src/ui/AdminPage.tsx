/*
 * #admin: for whoever runs this Desk server (docs/design-plan.md §9.4). Invisible to everyone else: the server
 * answers 404, and this page then says there's nothing here. The overview is one plain statement with the
 * exact figures small beside it, not a row of stat cards.
 */
import { useEffect, useState } from 'react'
import { api, useAuth } from '../lib/auth'
import { feel } from '../lib/feel'
import { Avatar } from './account'
import { Icon } from './bits'
import { toast } from './ui'
import { Empty, Wait } from './States'

interface Overview { people: number; off: number; orgs: number; spaces: number; online: number; rooms: number; signedInToday: number; storage: number; database: string; backups: { last: string | null; count: number } | null }
interface Person { id: string; name: string; email: string; color: number; photo: string | null; created: number; verified: boolean; off: boolean; seen: number | null; admin: boolean; listed: boolean }
interface Check { id: string; name: string; state: 'working' | 'attention' | 'not-set' | 'off'; says: string; test?: boolean }
interface Joining { mode: 'open' | 'invite' | 'domains'; domains: string[] }
interface Org { id: string; name: string; created: number; people: number; spaces: number | null }

const bytes = (n: number) => n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(2)} GB`
const ago = (t: number | null) => { if (!t) return 'never'; const m = Math.round((Date.now() - t) / 60_000); return m < 2 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago` }
const when = (b: string) => new Date(`${b.slice(0, 4)}-${b.slice(4, 6)}-${b.slice(6, 8)}T${b.slice(9, 11)}:${b.slice(11, 13)}:00Z`).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function AdminPage() {
  const auth = useAuth(), [o, setO] = useState<Overview | null | 'no'>(null), [checks, setChecks] = useState<Check[]>([])
  const load = () => {
    void api<Overview>('admin/overview').then(setO, () => setO('no'))
    void api<Check[]>('admin/checks').then(setChecks, () => {})
  }
  useEffect(load, [auth?.user.id])
  if (!auth) return <div className="page"><Empty draw={{ icon: 'keys' }} says="There’s nothing here." /></div>
  if (o === null) return <div className="page"><Wait shape="page" label="Opening server admin" /></div>
  if (o === 'no') return <div className="page"><Empty draw={{ icon: 'keys' }} says="There’s nothing here." /></div>
  const trouble = checks.filter(c => c.state === 'attention')
  return (
    <div className="page admin">
      <p className="eyebrow">This server</p>
      <h1 className="admin-say">{trouble.length ? `${trouble.map(c => c.name).join(' and ')} need${trouble.length === 1 ? 's' : ''} a look.` : 'Everything’s running.'}</h1>
      <p className="admin-figures">
        <span><b className="num">{o.people}</b> {o.people === 1 ? 'person' : 'people'}{o.off ? `, ${o.off} switched off` : ''}</span>
        <span><b className="num">{o.online}</b> connected now</span>
        <span><b className="num">{o.signedInToday}</b> signed in today</span>
        <span><b className="num">{o.spaces}</b> shared spaces</span>
        <span><b className="num">{o.orgs}</b> {o.orgs === 1 ? 'organisation' : 'organisations'}</span>
        <span><b className="num">{bytes(o.storage)}</b> stored ({o.database === 'sqlite' ? 'SQLite' : 'Postgres'})</span>
      </p>
      <People />
      <JoiningRules />
      <Orgs />
      <Checks checks={checks} />
      {o.backups && <Backups b={o.backups} reload={load} />}
    </div>
  )
}

function People() {
  const me = useAuth()?.user.id, [q, setQ] = useState(''), [list, setList] = useState<Person[] | null>(null)
  const load = () => void api<Person[]>(`admin/people?q=${encodeURIComponent(q)}`).then(setList, () => setList([]))
  useEffect(() => { const t = setTimeout(load, 160); return () => clearTimeout(t) }, [q])
  const act = async (p: Person, path: string, body: object, said: string) => { try { const r = await api<{ link?: string; sent?: boolean }>(`admin/people/${p.id}/${path}`, 'POST', body); feel('tap'); if (r?.link) { await navigator.clipboard.writeText(r.link).catch(() => {}); toast('Email isn’t set up, so the link is copied. Pass it on yourself; it works once, for an hour') } else toast(said); load() } catch { toast('That didn’t work') } }
  return (
    <section className="sec admin-sec" aria-labelledby="ad-people"><h2 id="ad-people">People{list && <span className="c num">{list.length}</span>}</h2>
      <label className="admin-find"><Icon n="search" s={15} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Find by name or email" aria-label="Find people" /></label>
      {!list ? <Wait label="Finding people" /> : !list.length ? <p className="sub">Nobody matches.</p> : <ul className="admin-people">{list.map(p => (
        <li key={p.id} className={p.off ? 'off' : ''}>
          <Avatar u={p} size={34} />
          <span className="ap-who"><b>{p.name}{p.admin && <em className="ap-tag">Admin</em>}{p.off && <em className="ap-tag quiet">Switched off</em>}</b><small>{p.email}{!p.verified && ' · not confirmed'} · last here {ago(p.seen)}</small></span>
          {p.id !== me && <span className="ap-acts">
            <button className="btn sm" onClick={() => void act(p, 'off', { off: !p.off }, p.off ? `${p.name} can sign in again` : `${p.name} is switched off and signed out everywhere`)}>{p.off ? 'Switch on' : 'Switch off'}</button>
            <button className="btn sm ghost" onClick={() => void act(p, 'sign-out', {}, `${p.name} is signed out everywhere`)}>Sign out everywhere</button>
            <button className="btn sm ghost" onClick={() => void act(p, 'reset', {}, `A reset link is on its way to ${p.email}`)}>Send a reset link</button>
            <button className="btn sm ghost" onClick={() => void act(p, 'admin', { admin: !p.admin }, p.admin ? `${p.name} no longer runs this server` : `${p.name} can now run this server`)}>{p.admin ? 'Remove admin' : 'Make admin'}</button>
          </span>}
        </li>))}</ul>}
    </section>
  )
}

function JoiningRules() {
  const [j, setJ] = useState<Joining | null>(null), [domains, setDomains] = useState('')
  useEffect(() => { void api<Joining>('admin/joining').then(x => { setJ(x); setDomains(x.domains.join(', ')) }, () => {}) }, [])
  if (!j) return null
  const save = (next: Joining) => void api<Joining>('admin/joining', 'PATCH', next).then(x => { setJ(x); setDomains(x.domains.join(', ')); feel('tap'); toast('Saved') }, () => toast('Couldn’t save'))
  return (
    <section className="sec admin-sec" aria-labelledby="ad-join"><h2 id="ad-join">Who may join</h2>
      <div className="seg" role="radiogroup" aria-label="Who may join">{([['open', 'Anyone'], ['invite', 'Invited people'], ['domains', 'These email domains']] as const).map(([k, l]) =>
        <button key={k} role="radio" aria-checked={j.mode === k} className={j.mode === k ? 'on' : ''} onClick={() => save({ ...j, mode: k })}>{l}</button>)}</div>
      {j.mode === 'domains' && <form className="admin-domains" onSubmit={e => { e.preventDefault(); save({ mode: 'domains', domains: domains.split(/[\s,]+/).filter(Boolean) }) }}>
        <input className="input" value={domains} onChange={e => setDomains(e.target.value)} placeholder="acme.com, acme.co.uk" aria-label="Email domains" /><button className="btn">Save</button></form>}
      <p className="sub">{j.mode === 'open' ? 'Anyone who can reach this server can make an account.' : j.mode === 'invite' ? 'Only people with an invitation link can make an account.' : 'People with these email addresses can make an account; anyone else needs an invitation.'}</p>
    </section>
  )
}

function Orgs() {
  const [list, setList] = useState<Org[] | null>(null)
  useEffect(() => { void api<Org[]>('admin/orgs').then(setList, () => setList([])) }, [])
  if (!list?.length) return null
  return (
    <section className="sec admin-sec" aria-labelledby="ad-orgs"><h2 id="ad-orgs">Organisations<span className="c num">{list.length}</span></h2>
      <ul className="admin-list">{list.map(g => <li key={g.id}><a href={`#org-${g.id}`}>{g.name}</a><small>{g.people} {g.people === 1 ? 'person' : 'people'}{g.spaces != null && ` · ${g.spaces} spaces`}</small></li>)}</ul>
    </section>
  )
}

function Checks({ checks }: { checks: Check[] }) {
  const said = { working: 'Working', attention: 'Needs a look', 'not-set': 'Not set up', off: 'Off' } as const
  return (
    <section className="sec admin-sec" aria-labelledby="ad-checks"><h2 id="ad-checks">Setup checks</h2>
      <ul className="admin-checks">{checks.map(c => (
        <li key={c.id} data-state={c.state}><i aria-hidden="true" /><span><b>{c.name}</b><small>{c.says}</small></span><em>{said[c.state]}</em>
          {c.test && <button className="btn sm" onClick={() => void api<{ ok: boolean }>('admin/checks/mail', 'POST').then(r => toast(r.ok ? 'Sent. Check your inbox' : 'It didn’t send. Check SMTP_URL'), () => toast('It didn’t send'))}>Send a test</button>}</li>))}</ul>
    </section>
  )
}

function Backups({ b, reload }: { b: { last: string | null; count: number }; reload: () => void }) {
  return (
    <section className="sec admin-sec" aria-labelledby="ad-back"><h2 id="ad-back">Backups</h2>
      <p className="sub">{b.last ? `Last copy ${when(b.last)}. ${b.count} kept.` : 'No copy yet. One is made every night.'}</p>
      <button className="btn" onClick={() => void api<{ name: string }>('admin/backup', 'POST').then(() => { feel('success'); toast('Backed up'); reload() }, () => toast('Couldn’t back up'))}>Back up now</button>
    </section>
  )
}
