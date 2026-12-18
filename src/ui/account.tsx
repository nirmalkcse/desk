import { useEffect, useRef, useState } from 'react'
import { api, AUTH_MESSAGE, ApiError, signOut, updateMe, useAuth } from '../lib/auth'
import { canEdit, canSay, createInvite, joinInvite, leaveSpace, membersOf, myOrgs, orgOf, refreshSpaces, removeMember, roleOf, setMemberRole, shareSpace, syncOf, useSync, loadMembers, type Member, type Role } from '../lib/sync'
import { initials } from '../rooms/me'
import { useAppState } from '../lib/store'
import { Icon, lab } from './bits'
import { setUI, toast } from './ui'
import { AccountForm, Colours, Security } from './signin'
import { Face, RoomSetting } from './Post'
import { go } from './route'
import { Tools } from './Tools'
import { Wait } from './States'

export function Avatar({ u, size = 26, ring }: { u: { name: string; color: number }; size?: number; ring?: boolean }) {
  return <span role="img" aria-label={u.name} className={'av' + (ring ? ' ring' : '')} title={u.name} style={{ width: size, height: size, background: lab(u.color), fontSize: size * 0.38 }} data-i={initials(u.name)} />
}

export function AccountDialog() {
  const auth = useAuth()
  const close = () => setUI({ account: false })
  const [name, setName] = useState(auth?.user.name ?? '')
  return (
    <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
      <div className={'dialog' + (auth ? ' wide' : '')} role="dialog" aria-label="Account">
        {!auth ? <AccountForm onDone={close} why="Sign in to share spaces and keep your name in rooms." /> : (
          <div className="acct">
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 12 }}><Avatar u={auth.user} size={44} /><div><b>{auth.user.name}</b><div className="sub" style={{ margin: 0 }}>{auth.user.email}</div></div></div>
            <input className="input" value={name} aria-label="Your name" onChange={e => setName(e.target.value)} onBlur={() => { if (name.trim() && name.trim() !== auth.user.name) updateMe({ name: name.trim() }).then(() => toast('Name updated')).catch(() => toast('Couldn’t update your name')) }} />
            <Colours value={auth.user.color} pick={color => void updateMe({ color }).catch(() => {})} />
            <RoomSetting />
            <Tools />
            <Security />
            <button className="btn wide" onClick={() => { signOut(); close(); toast('Signed out') }}>Sign out</button>
          </div>
        )}
      </div>
    </div>
  )
}

/** #join-<token>: accept an invite, signing in first if needed. */
export function JoinPage({ token }: { token: string }) {
  const auth = useAuth()
  const [err, setErr] = useState('')
  const tried = useRef(false)
  useEffect(() => {
    if (!auth || tried.current) return
    tried.current = true
    joinInvite(token).then(r => { toast(`You joined “${r.name}”`); go(`s-${r.id}`) })
      .catch(e => setErr(e instanceof ApiError && e.code === 'invite-invalid' ? 'This invite link has expired or was already replaced. Ask for a new one.' : AUTH_MESSAGE[e instanceof ApiError ? e.code : 'failed'] ?? AUTH_MESSAGE.failed))
  }, [auth, token])
  return (
    <div className="gate"><div className="dialog">
      {!auth ? <AccountForm why="You've been invited to a shared space. Create an account or sign in to join." />
        : err ? <><h2>Couldn’t join</h2><p className="sub">{err}</p><button className="btn" onClick={() => go('desk')}>Back to my desk</button></>
          : <Wait label="Joining" />}
    </div></div>
  )
}

const ROLE_LABEL: Record<Role, string> = { owner: 'Owner', editor: 'Can edit', commenter: 'Can comment', viewer: 'Can view' }

export function ShareDialog({ id }: { id: string }) {
  const s = useAppState()
  const auth = useAuth()
  useSync()
  const sp = s.spaces.find(x => x.id === id)
  const [busy, setBusy] = useState(false)
  const [link, setLink] = useState('')
  const [inviteRole, setInviteRole] = useState<'editor' | 'commenter' | 'viewer'>('editor')
  useEffect(() => { if (sp?.shared) loadMembers(id) }, [id, sp?.shared])
  const close = () => setUI({ share: null })
  const homes = myOrgs().filter(o => o.role !== 'guest'), [home, setHome] = useState(() => homes[0]?.id ?? '')
  if (!sp) return null
  const myRole = roleOf(id)
  const fail = (e: unknown) => toast(e instanceof ApiError ? (e.code === 'last-owner' ? 'A space needs at least one owner. Make someone else an owner first.' : AUTH_MESSAGE[e.code] ?? 'That didn’t work. Try again.') : 'That didn’t work. Try again.')
  return (
    <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
      <div className="dialog share" role="dialog" aria-label={`Share ${sp.name}`}>
        {!auth ? <AccountForm why={`Create an account to share “${sp.name}” with classmates or teammates.`} /> : !sp.shared ? (
          <>
            <h2>Share “{sp.name}”</h2>
            <p className="sub">One live board for everyone invited</p>
            {homes.length > 0 && <label className="share-home">Keep it in <select value={home} onChange={e => setHome(e.target.value)}><option value="">Just the people I invite</option>{homes.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
            <button className="btn primary wide" disabled={busy} onClick={async () => { setBusy(true); try { await shareSpace(id, home || null); toast('Shared') } catch (e) { fail(e) } setBusy(false) }}>{busy ? 'Sharing…' : 'Share this space'}</button>
          </>
        ) : (
          <>
            <h2>Share “{sp.name}”</h2>
            {canEdit(id) && (
              <div className="invite">
                <select aria-label="Invite as" value={inviteRole} onChange={e => { setInviteRole(e.target.value as 'editor' | 'commenter' | 'viewer'); setLink('') }}>
                  <option value="editor">Can edit</option><option value="commenter">Can comment</option><option value="viewer">Can view</option>
                </select>
                {link
                  ? <div className="row-c" style={{ justifyContent: 'stretch', flexWrap: 'nowrap' }}><input className="input" readOnly value={link} aria-label="Invite link" onFocus={e => e.target.select()} /><button className="btn primary" onClick={async () => { try { await navigator.clipboard.writeText(link); toast('Link copied') } catch { toast('Couldn’t copy') } }}>Copy</button></div>
                  : <button className="btn primary wide" onClick={async () => { try { setLink(await createInvite(id, inviteRole)) } catch (e) { fail(e) } }}>Create invite link</button>}
                <p className="ai-note">Link valid 7 days</p>
              </div>
            )}
            {myRole === 'owner' && <ShareWith id={id} fail={fail} />}
            <h4>People</h4>
            <ul className="members">
              {membersOf(id).map((m: Member) => (
                <li key={m.id}>
                  <Face u={m} space={id} /><span className="who"><b>{m.name}{m.id === auth.user.id ? ' (you)' : ''}</b></span>
                  {m.via ? <span className="sub" style={{ margin: 0 }}>{ROLE_LABEL[m.role]} · {m.via === 'everyone' ? 'everyone' : m.via}</span> : myRole === 'owner' && m.id !== auth.user.id ? (
                    <>
                      <select aria-label={`Role for ${m.name}`} value={m.role} onChange={e => setMemberRole(id, m.id, e.target.value as Role).catch(fail)}>
                        {(['owner', 'editor', 'commenter', 'viewer'] as Role[]).map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                      </select>
                      <button className="icon" aria-label={`Remove ${m.name}`} onClick={() => removeMember(id, m.id).then(() => toast(`${m.name} removed`)).catch(fail)}><Icon n="x" s={15} /></button>
                    </>
                  ) : <span className="sub" style={{ margin: 0 }}>{ROLE_LABEL[m.role]}</span>}
                </li>
              ))}
            </ul>
            <div className="row-c" style={{ justifyContent: 'space-between', marginTop: 14 }}>
              <button className="btn ghost" onClick={() => { if (confirmLeave(sp.name)) leaveSpace(id).then(() => { close(); go('desk'); toast(`You left “${sp.name}”`) }).catch(fail) }}>Leave space</button>
              <span className="grow" /><button className="btn ghost" onClick={() => { close(); go(`connect-${id}`) }}>Connections</button>
              <button className="btn" onClick={close}>Done</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

// Leaving removes the space from this device, so ask with a second click rather than a dialog.
let armed = 0
function confirmLeave(name: string) {
  if (Date.now() - armed < 4000) { armed = 0; return true }
  armed = Date.now(); toast(`Click “Leave space” again to leave “${name}”`, undefined, 4000)
  return false
}

/** Avatars of who else is looking at this space right now, plus sync state. */
export function SpacePresence({ id }: { id: string }) {
  useSync()
  const sy = syncOf(id)
  if (!sy) return null
  const others = sy.viewers()
  const st = sy.status
  return (
    <span className="presence">
      {others.slice(0, 4).map(u => <Face key={u.id} u={u} ring space={id} />)}
      {others.length > 4 && <span className="more">+{others.length - 4}</span>}
      {st !== 'online' && <span className="sub" role="status" style={{ margin: 0 }} title="Changes are saved here and will sync when you reconnect.">{st === 'offline' ? 'Offline' : 'Reconnecting…'}</span>}
      {!canEdit(id) && <span className="badge">{canSay(id) ? 'Can comment' : 'View only'}</span>}
    </span>
  )
}

interface Detail { org: string | null; orgRole: 'editor' | 'commenter' | 'viewer' | null; teams: { id: string; name: string; role: Role; people: number }[] }
/** Whole teams, or the whole organisation, at once. */
function ShareWith({ id, fail }: { id: string; fail: (e: unknown) => void }) {
  const [d, setD] = useState<Detail | null>(null), [teams, setTeams] = useState<{ id: string; name: string }[]>([]), org = orgOf(id), homes = myOrgs().filter(o => o.role !== 'guest')
  const load = () => void api<Detail>(`spaces/${id}`).then(async x => { setD(x); if (x.org) setTeams(await api(`orgs/${x.org}/teams`).catch(() => []) as { id: string; name: string }[]) }, () => {})
  useEffect(load, [id]) // eslint-disable-line react-hooks/exhaustive-deps
  const run = (p: Promise<unknown>) => void p.then(() => { load(); void loadMembers(id); void refreshSpaces() }, fail)
  if (!d || (!d.org && !homes.length)) return null
  const free = teams.filter(t => !d.teams.some(x => x.id === t.id)), pick = (v: Role | null, f: (r: Role | null) => void, l: string) => <select aria-label={l} value={v ?? ''} onChange={e => f((e.target.value || null) as Role | null)}><option value="">No access</option><option value="viewer">Can view</option><option value="commenter">Can comment</option><option value="editor">Can edit</option></select>
  return <>
    <h4>{d.org ? org?.name ?? 'Organisation' : 'Organisation'}</h4>
    <ul className="members">
      {!d.org && homes.map(o => <li key={o.id}><span className="who"><b>{o.name}</b></span><button className="btn" onClick={() => run(api(`spaces/${id}`, 'PATCH', { org: o.id }))}>Move it here</button></li>)}
      {d.org && <li><Icon n="space" s={18} /><span className="who"><b>Everyone</b></span>{pick(d.orgRole, r => run(api(`spaces/${id}`, 'PATCH', { orgRole: r })), 'What everyone can do')}</li>}
      {d.teams.map(t => <li key={t.id}><Icon n="space" s={18} /><span className="who"><b>{t.name}</b></span>{pick(t.role, r => run(api(`spaces/${id}/teams`, 'POST', { team: t.id, role: r })), `What ${t.name} can do`)}</li>)}
      {d.org && free.length > 0 && <li><Icon n="plus" s={16} /><span className="who"><select aria-label="Add a team" value="" onChange={e => run(api(`spaces/${id}/teams`, 'POST', { team: e.target.value, role: 'editor' }))}><option value="" disabled>Add a team…</option>{free.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></span></li>}
    </ul>
  </>
}
