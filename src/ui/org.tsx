/*
 * An organisation: who's in it, the teams, what's shared, the rules, and the record. One quiet page.
 * People see what they can use; admins see the controls.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, apiText, ApiError, useAuth, type OrgRef } from '../lib/auth'
import { adopt, refreshSpaces, useSync, myOrgs } from '../lib/sync'
import { feel, SWITCH } from '../lib/feel'
import { Avatar } from './account'
import { HoldButton, Icon, ago, shake } from './bits'
import { AccountForm, why } from './signin'
import { Company } from './Company'
import { apiUrl } from '../lib/server'
import { go } from './route'
import { setUI, toast } from './ui'
import { Wait } from './States'

type Role = OrgRef['role']
interface Org { id: string; name: string; role: Role; people: number; guests: number; teams: number; spaces: number; settings?: { twoStep?: boolean; ssoOnly?: boolean; guests?: boolean; create?: string; keepDays?: number; hold?: boolean } }
interface Person { id: string; name: string; color: number; email: string; role: Role; teams: string[]; seen?: number; off?: boolean; twoStep?: boolean }
interface Team { id: string; name: string; color: number; people: number; spaces: number }
interface Sp { id: string; name: string; owner: string; people: number; orgRole: string | null; in: boolean }
interface Entry { id: string; at: number; actor_name: string | null; action: string; target: string | null; detail: Record<string, unknown>; ip: string | null }
const ROLE: Record<Role, string> = { owner: 'Owner', admin: 'Admin', member: 'Member', guest: 'Guest' }
export const isAdmin = (r?: Role) => r === 'owner' || r === 'admin'
const say: Record<string, string> = { 'set-up-yours-first': 'Turn on two-step sign-in for yourself first, so you aren’t locked out.', 'last-owner': 'Someone has to own this. Make another person an owner first.', forbidden: 'Only someone above you can do that.', 'has-own-spaces': 'They also have spaces that aren’t this organisation’s, so only they can reset it.', 'in-other-organisations': 'They belong to another organisation too, so only they can reset it.', 'guests-not-in-teams': 'Guests can’t be in teams. Make them a member first.', 'on-hold': 'Nothing can be deleted while a hold is on.', 'name-differs': 'That isn’t the name.' }
const fail = (e: unknown) => toast((e instanceof ApiError && say[e.code]) || why(e))

/** Data from the server, and a way to ask again. */
function useGet<T>(path: string | null) {
  const [v, set] = useState<T | null>(null), at = useRef(path)
  at.current = path
  const load = useCallback(() => { if (path) void api<T>(path).then(x => { if (at.current === path) set(x) }, () => {}) }, [path])
  useEffect(() => { set(null); load() }, [load])
  return [v, load] as const
}
const copy = (t: string, what = 'Link copied') => navigator.clipboard.writeText(t).then(() => { feel('tap'); toast(what) }, () => toast('Couldn’t copy'))

export function OrgPage({ id }: { id: string }) {
  useSync(); const auth = useAuth(), [org, load] = useGet<Org>(auth ? `orgs/${id}` : null), [tab, setTab] = useState('people')
  if (!auth) return <div className="gate"><div className="dialog"><AccountForm start="in" /></div></div>
  if (!org) return <div className="page"><Wait shape="page" label="Opening the organisation" /></div>
  const admin = isAdmin(org.role), need = myOrgs().find(o => o.id === id)?.needs
  const tabs: [string, string][] = [['people', 'People'], ['teams', 'Teams'], ['spaces', 'Spaces'], ...(admin ? [['rules', 'Rules'], ['company', 'Sign-in'], ['record', 'Record']] as [string, string][] : [])]
  return (
    <div className="page org">
      <header className="org-h"><OrgMark name={org.name} size={52} /><div>{admin ? <input className="org-name" defaultValue={org.name} key={org.name} aria-label="Organisation name" onBlur={e => { const n = e.target.value.trim(); if (n && n !== org.name) void api(`orgs/${id}`, 'PATCH', { name: n }).then(() => { load(); void refreshSpaces() }, fail); else e.target.value = org.name }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} /> : <h1 className="org-name">{org.name}</h1>}<p className="sub">{org.people} {org.people === 1 ? 'person' : 'people'}{org.guests ? `, ${org.guests} of them guests` : ''} · You’re {ROLE[org.role] === 'Admin' || ROLE[org.role] === 'Owner' ? 'an' : 'a'} {ROLE[org.role].toLowerCase()}</p></div></header>
      {need && <div className="org-need" role="alert"><Icon n="keys" s={18} /><span><b>{org.name} asks for two-step sign-in.</b> Its spaces open once it’s on.</span><button className="btn primary" onClick={() => setUI({ account: true })}>Set it up</button></div>}
      {org.role !== 'guest' && <>
        <div className="seg" role="tablist" aria-label="Organisation">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
        {tab === 'people' && <People org={org} reload={load} />}{tab === 'teams' && <Teams org={org} />}{tab === 'spaces' && <Spaces org={org} />}{tab === 'rules' && <Rules org={org} reload={load} />}{tab === 'company' && <Company id={id} own={org.role === 'owner'} />}{tab === 'record' && <Record org={org} />}
      </>}
      <button className="linkish quiet org-leave" onClick={() => void api(`orgs/${id}/people/${auth.user.id}`, 'DELETE').then(() => { toast(`You left ${org.name}`); void refreshSpaces(); go('desk') }, fail)}>Leave {org.name}</button>
    </div>
  )
}
/** Initials on a square of paper: an organisation's mark until it has its own. */
export const OrgMark = ({ name, size = 28 }: { name: string; size?: number }) => <span className="org-mark" aria-hidden="true" style={{ width: size, height: size, fontSize: size * 0.4 }}>{name.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase()}</span>

function People({ org, reload }: { org: Org; reload: () => void }) {
  const [q, setQ] = useState(''), [late, setLate] = useState(''), [open, setOpen] = useState<string | null>(null), [invite, setInvite] = useState(false), me = useAuth()!.user.id, admin = isAdmin(org.role)
  useEffect(() => { const t = setTimeout(() => setLate(q), 180); return () => clearTimeout(t) }, [q])
  const [list, load] = useGet<Person[]>(`orgs/${org.id}/people?q=${encodeURIComponent(late)}`), [teams] = useGet<Team[]>(`orgs/${org.id}/teams`)
  const run = (p: Promise<unknown>, ok?: string) => void p.then(() => { if (ok) toast(ok); load(); reload() }, fail)
  return (
    <section className="sec">
      <div className="org-bar"><input className="input" placeholder="Find someone" aria-label="Find someone" value={q} onChange={e => setQ(e.target.value)} />{admin && <button className="btn primary" aria-expanded={invite} onClick={() => setInvite(!invite)}><Icon n="plus" s={15} />Invite</button>}</div>
      {invite && <Invite org={org} />}
      <ul className="folk">{list?.map(p => (
        <li key={p.id} className={p.off ? 'off' : ''}>
          <button className="folk-r" disabled={!admin} aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>
            <Avatar u={p} size={34} /><span className="who"><b>{p.name}{p.id === me ? ' (you)' : ''}</b><small>{p.email}</small></span>
            <span className="folk-t">{p.teams.map(t => teams?.find(x => x.id === t)?.name).filter(Boolean).join(', ')}</span>
            {admin && <span className="folk-s" title={p.twoStep ? 'Two-step sign-in is on' : 'Two-step sign-in is off'}>{p.off ? 'Switched off' : p.seen ? ago(p.seen) : 'Never signed in'}{!p.twoStep && <i className="warn-dot" />}</span>}
            <span className="badge">{ROLE[p.role]}</span>
          </button>
          {open === p.id && admin && <div className="folk-more">
            <label>Role <select value={p.role} onChange={e => run(api(`orgs/${org.id}/people/${p.id}`, 'PATCH', { role: e.target.value }))}>{(['owner', 'admin', 'member', 'guest'] as Role[]).map(r => <option key={r} value={r} disabled={r === 'owner' && org.role !== 'owner'}>{ROLE[r]}</option>)}</select></label>
            {p.role !== 'guest' && !!teams?.length && <span className="chips">{teams.map(t => { const on = p.teams.includes(t.id); return <button key={t.id} className={'pickchip' + (on ? ' on' : '')} aria-pressed={on} onClick={() => run(api(`orgs/${org.id}/teams/${t.id}/people`, 'POST', { user: p.id, in: !on }))}>{t.name}</button> })}</span>}
            {p.id !== me && <span className="row-c start"><button className="btn" onClick={() => void api<{ link: string }>(`orgs/${org.id}/people/${p.id}/reset-link`, 'POST').then(r => copy(r.link, 'Password link copied. It works for a day.'), fail)}>Copy a password link</button><button className="btn" onClick={() => run(api(`orgs/${org.id}/people/${p.id}/sign-out`, 'POST'), `${p.name} is signed out everywhere`)}>Sign out</button><HoldButton onDone={() => run(api(`orgs/${org.id}/people/${p.id}`, 'DELETE'), `${p.name} removed`)}>Hold to remove</HoldButton></span>}
          </div>}
        </li>))}
      </ul>
      {list && !list.length && <p className="sub">Nobody by that name.</p>}
      {list?.length === 200 && <p className="sub">Showing the first 200. Search to find someone else.</p>}
    </section>
  )
}
function Invite({ org }: { org: Org }) {
  const [role, setRole] = useState<Role>('member'), [emails, setEmails] = useState(''), [out, setOut] = useState<{ email: string | null; link: string; sent: boolean }[] | null>(null)
  const send = () => void api<{ invites: typeof out }>(`orgs/${org.id}/invites`, 'POST', { role, emails: emails.split(/[\s,;]+/).filter(Boolean) }).then(r => { setOut(r.invites); setEmails(''); feel('success') }, fail)
  return (
    <div className="org-invite">
      <textarea className="input" rows={2} placeholder="Email addresses, or leave empty for a link anyone can use" aria-label="Email addresses" value={emails} onChange={e => setEmails(e.target.value)} />
      <div className="row-c"><select aria-label="Invite as" value={role} onChange={e => setRole(e.target.value as Role)}><option value="member">Member</option><option value="guest">Guest, only what they’re invited to</option><option value="admin">Admin</option></select><button className="btn primary" onClick={send}>{emails.trim() ? 'Invite' : 'Create a link'}</button></div>
      {out && <ul className="devices">{out.map(i => <li key={i.link}><span>{i.email ?? 'Anyone with this link'}<small>{i.sent ? 'Emailed' : 'Send them this link. It works for 14 days.'}</small></span><button className="btn" onClick={() => void copy(i.link)}>Copy</button></li>)}</ul>}
    </div>
  )
}
function Teams({ org }: { org: Org }) {
  const [list, load] = useGet<Team[]>(`orgs/${org.id}/teams`), box = useRef<HTMLInputElement>(null), admin = isAdmin(org.role)
  return (
    <section className="sec">
      {admin && <form className="org-bar" onSubmit={e => { e.preventDefault(); const n = box.current!.value.trim(); if (!n) return shake(box.current); void api(`orgs/${org.id}/teams`, 'POST', { name: n, color: (list?.length ?? 0) % 8 }).then(() => { box.current!.value = ''; load(); feel('success') }, fail) }}><input ref={box} className="input" placeholder="New team" aria-label="New team" /><button className="btn primary">Create</button></form>}
      <ul className="folk">{list?.map(t => <li key={t.id}><div className="folk-r"><OrgMark name={t.name} size={34} /><span className="who"><b>{t.name}</b><small>{t.people} {t.people === 1 ? 'person' : 'people'} · {t.spaces} {t.spaces === 1 ? 'space' : 'spaces'}</small></span>{admin && <HoldButton onDone={() => void api(`orgs/${org.id}/teams/${t.id}`, 'DELETE').then(load, fail)}>Hold to delete</HoldButton>}</div></li>)}</ul>
      {list && !list.length && <p className="calm">No teams yet. A team gets access to a space all at once, and so does anyone who joins it later.</p>}
      {!!list?.length && admin && <p className="sub">Put people in teams from the People tab.</p>}
    </section>
  )
}
function Spaces({ org }: { org: Org }) {
  const [list, load] = useGet<Sp[]>(`orgs/${org.id}/spaces`)
  return (
    <section className="sec">
      <ul className="folk">{list?.map(s => <li key={s.id}><div className="folk-r"><OrgMark name={s.name} size={34} /><span className="who"><b>{s.name}</b><small>{s.owner ?? 'Nobody'} owns it · {s.people} invited{s.orgRole ? ` · Everyone can ${s.orgRole === 'editor' ? 'edit' : 'view'}` : ''}</small></span>
        {s.in ? <button className="btn" onClick={() => go(`s-${s.id}`)}>Open</button> : <button className="btn" onClick={() => void api<Parameters<typeof adopt>[0]>(`orgs/${org.id}/spaces/${s.id}/join`, 'POST').then(r => { adopt(r); go(`s-${r.id}`); load() }, fail)}>{s.orgRole ? 'Join' : 'Enter as admin'}</button>}</div></li>)}</ul>
      {list && !list.length && <p className="calm">{isAdmin(org.role) ? 'Nothing here yet. Open a space, choose Share, and put it in' : 'No space is open to everyone in'} {org.name}.</p>}
      {isAdmin(org.role) && !!list?.length && <p className="sub">You can see that a space exists, not what’s in it. Entering a closed one is written in the record.</p>}
    </section>
  )
}
function Rules({ org, reload }: { org: Org; reload: () => void }) {
  // It moves when you touch it, and goes back if the server says no.
  const [mine, setMine] = useState<NonNullable<Org['settings']>>({}), s = { ...org.settings, ...mine }, set = (v: object) => { feel('tap'); setMine(m => ({ ...m, ...v })); void api(`orgs/${org.id}`, 'PATCH', { settings: v }).then(() => { reload(); void refreshSpaces() }, e => { setMine({}); fail(e) }) }, own = org.role === 'owner', [name, setName] = useState('')
  const sw = (k: 'twoStep' | 'ssoOnly' | 'guests' | 'hold', t: string, d: string, off = false) => <label className="set"><div><b>{t}</b><small>{d}</small></div><input type="checkbox" role="switch" {...SWITCH} checked={!!s[k]} disabled={off} onChange={e => set({ [k]: e.target.checked })} /></label>
  return (
    <section className="sec rules">
      {sw('twoStep', 'Everyone uses two-step sign-in', 'A code, a passkey or company sign-in. Spaces stay shut until it’s on.')}
      {sw('ssoOnly', 'Only company sign-in', 'Passwords stop working for everyone except owners.', !own)}
      {sw('guests', 'Outsiders can be invited', 'Clients and partners, as guests. They see only what they’re invited to.')}
      <label className="set"><div><b>Who can add spaces</b><small>To share them with people here</small></div><select value={s.create} onChange={e => set({ create: e.target.value })}><option value="members">Any member</option><option value="admins">Admins</option></select></label>
      <label className="set"><div><b>Empty the drawer</b><small>Archived cards are deleted for good after this long</small></div><select value={s.keepDays ?? 0} onChange={e => set({ keepDays: Number(e.target.value) })}><option value={0}>Never</option>{[30, 90, 365, 1095, 2555].map(d => <option key={d} value={d}>{d < 365 ? `${d} days` : `${Math.round(d / 365)} ${d === 365 ? 'year' : 'years'}`}</option>)}</select></label>
      {sw('hold', 'Legal hold', 'Whatever people delete is kept aside, and the drawer isn’t emptied, until this is off.', !own)}
      {own && <div className="set"><div><b>Take everything</b><small>People, every space (closed ones too), documents, attachments and the record, in one zip file. Taking it is written in the record</small></div><button className="btn" onClick={() => void api<{ path: string }>(`orgs/${org.id}/export`, 'POST', {}).then(r => { const a = document.createElement('a'); a.href = apiUrl(`api/${r.path}`); a.download = ''; a.click(); toast('Getting it ready. It downloads as it’s made') }, fail)}>Download</button></div>}
      {own && <div className="set danger"><div><b>Delete {org.name}</b><small>Its spaces go back to the people in them. Type the name to confirm.</small></div><span className="row-c"><input className="input" aria-label="Type the name to confirm" value={name} onChange={e => setName(e.target.value)} />{name === org.name && <HoldButton onDone={() => void api(`orgs/${org.id}`, 'DELETE', { name }).then(() => { toast(`${org.name} deleted`); void refreshSpaces(); go('desk') }, fail)}>Hold to delete</HoldButton>}</span></div>}
    </section>
  )
}
const ACTION: Record<string, string> = { 'sign-in': 'signed in', 'sign-in.failed': 'failed to sign in', 'sign-in.linked': 'linked a company account', 'password.changed': 'changed their password', 'password.reset': 'reset their password', 'two-step.on': 'turned on two-step sign-in', 'two-step.off': 'turned off two-step sign-in', 'passkey.added': 'added a passkey', 'passkey.removed': 'removed a passkey', 'organisation.created': 'created the organisation', 'organisation.renamed': 'renamed the organisation', 'organisation.settings': 'changed the rules', 'organisation.exported': 'took a copy of everything', 'organisation.emptied': 'emptied the drawer (automatic)', 'company.domain-added': 'added a domain', 'company.domain-proved': 'proved a domain', 'company.domain-removed': 'removed a domain', 'company.sign-in-set': 'set up company sign-in', 'company.sign-in-removed': 'removed company sign-in', 'company.directory-on': 'connected a directory', 'company.directory-off': 'disconnected the directory', 'people.closed': 'closed an account (directory)', 'people.opened': 'opened an account again (directory)', 'space.connected': 'connected a space to another tool', 'space.disconnected': 'disconnected a tool', 'token.made': 'made an access token', 'token.removed': 'removed an access token', 'people.invited': 'invited people', 'people.joined': 'joined', 'people.role': 'changed someone’s role', 'people.removed': 'removed someone', 'people.left': 'left', 'people.reset-link': 'made a password link for someone', 'people.signed-out': 'signed someone out', 'team.created': 'created a team', 'team.renamed': 'renamed a team', 'team.deleted': 'deleted a team', 'team.added': 'added someone to a team', 'team.removed': 'took someone out of a team', 'space.shared': 'shared a space', 'space.moved': 'moved a space', 'space.deleted': 'deleted a space', 'space.added': 'added someone to a space', 'space.role': 'changed a role in a space', 'space.removed': 'removed someone from a space', 'space.left': 'left a space', 'space.joined': 'joined a space', 'space.admin-entered': 'entered a closed space as admin', 'space.team': 'changed a team’s access', 'space.invite': 'made an invite link', 'space.open-to-all': 'changed who can open a space', 'audit.exported': 'downloaded the record' }
function Record({ org }: { org: Org }) {
  const [rows, setRows] = useState<Entry[]>([]), [what, setWhat] = useState(''), [end, setEnd] = useState(false)
  const load = useCallback((before = '') => void api<Entry[]>(`orgs/${org.id}/audit?what=${what}&before=${before}`).then(r => { setRows(x => (before ? [...x, ...r] : r)); setEnd(r.length < 100) }, fail), [org.id, what])
  useEffect(() => load(), [load])
  const save = async () => { try { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([await apiText(`orgs/${org.id}/audit?as=csv&what=${what}`)], { type: 'text/csv' })); a.download = 'desk-record.csv'; a.click(); URL.revokeObjectURL(a.href) } catch (e) { fail(e) } }
  return (
    <section className="sec">
      <div className="org-bar"><select aria-label="Show" value={what} onChange={e => setWhat(e.target.value)}><option value="">Everything</option><option value="sign-in">Sign-ins</option><option value="people">People</option><option value="team">Teams</option><option value="space">Spaces</option><option value="organisation">Rules</option></select><span className="grow" /><button className="btn" onClick={() => void save()}>Download</button></div>
      <ol className="record">{rows.map(r => <li key={r.id}><time>{new Date(r.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</time><span><b>{r.actor_name ?? 'Desk'}</b> {ACTION[r.action] ?? r.action}{Object.keys(r.detail).length > 0 && <small>{Object.entries(r.detail).filter(([, v]) => v !== null && v !== '' && !(Array.isArray(v) && !v.length)).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`).join(' · ')}</small>}</span><em>{r.ip}</em></li>)}</ol>
      {!end && rows.length > 0 && <button className="btn ghost wide" onClick={() => load(rows.at(-1)!.id)}>Earlier</button>}
    </section>
  )
}

/** #team-<token>: join an organisation. */
export function TeamPage({ token }: { token: string }) {
  const auth = useAuth(), [err, setErr] = useState(''), tried = useRef(false)
  useEffect(() => { if (!auth || tried.current) return; tried.current = true; api<OrgRef>('orgs/join', 'POST', { token }).then(async o => { await refreshSpaces(); toast(`You’re in ${o.name}`); go(`org-${o.id}`) }, e => setErr(e instanceof ApiError && e.code === 'invite-invalid' ? 'This invitation has expired, or was meant for a different email address.' : why(e))) }, [auth, token])
  return <div className="gate"><div className="dialog">{!auth ? <AccountForm why="You’ve been invited. Create an account or sign in to join." /> : err ? <><h2>Couldn’t join</h2><p className="sub">{err}</p><button className="btn" onClick={() => go('desk')}>Back to my desk</button></> : <Wait label="Joining" />}</div></div>
}
/** In your menu: the organisations you're in, and a way to start one. */
export function OrgMenu({ close }: { close: () => void }) {
  useSync(); const auth = useAuth(), [on, setOn] = useState(false), box = useRef<HTMLInputElement>(null), orgs = myOrgs()
  if (!auth) return null
  return <>
    {orgs.map(o => <a key={o.id} className="rise-row" href={`#org-${o.id}`} onClick={close}><OrgMark name={o.name} size={22} />{o.name}{o.needs && <i className="warn-dot" />}</a>)}
    {on ? <form className="rise-row" onSubmit={e => { e.preventDefault(); const n = box.current!.value.trim(); if (!n) return shake(box.current); void api<OrgRef>('orgs', 'POST', { name: n }).then(async o => { await refreshSpaces(); feel('success'); close(); go(`org-${o.id}`) }, fail) }}><input ref={box} className="input" autoFocus placeholder="Organisation name" aria-label="Organisation name" /></form>
      : <button className="rise-row" onClick={() => setOn(true)}><Icon n="plus" s={16} />{orgs.length ? 'New organisation' : 'Set up an organisation'}</button>}
  </>
}
