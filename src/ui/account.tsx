import { useEffect, useRef, useState } from 'react'
import { AUTH_MESSAGE, ApiError, signIn, signOut, signUp, updateMe, useAuth } from '../lib/auth'
import { createInvite, joinInvite, leaveSpace, membersOf, removeMember, roleOf, setMemberRole, shareSpace, syncOf, useSync, loadMembers, type Member, type Role } from '../lib/sync'
import { initials } from '../rooms/me'
import { useAppState } from '../lib/store'
import { Icon, lab, shake } from './bits'
import { setUI, toast } from './ui'
import { Wordmark } from './Logo'
import { go } from './route'

export function Avatar({ u, size = 26, ring }: { u: { name: string; color: number }; size?: number; ring?: boolean }) {
  return <span className={'av' + (ring ? ' ring' : '')} title={u.name} style={{ width: size, height: size, background: lab(u.color), fontSize: size * 0.38 }}>{initials(u.name)}</span>
}

/** Sign in or create an account. `why` explains what it's for (sharing, joining). */
export function AccountForm({ why, onDone }: { why?: string; onDone?: () => void }) {
  const [mode, setMode] = useState<'in' | 'up'>('up')
  const [f, setF] = useState({ name: '', email: '', password: '', color: Math.floor(Math.random() * 8) })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLFormElement>(null)
  const submit = async () => {
    setBusy(true); setErr('')
    try {
      if (mode === 'up') await signUp(f.name.trim(), f.email.trim(), f.password, f.color)
      else await signIn(f.email.trim(), f.password)
      toast(mode === 'up' ? `Welcome, ${f.name.trim().split(' ')[0]}` : 'Signed in')
      onDone?.()
    } catch (e) { setErr(AUTH_MESSAGE[e instanceof ApiError ? e.code : 'failed'] ?? AUTH_MESSAGE.failed); shake(box.current) }
    setBusy(false)
  }
  return (
    <form ref={box} className="acct" onSubmit={e => { e.preventDefault(); submit() }}>
      <Wordmark height={25} />
      <h2>{mode === 'up' ? 'Create your account' : 'Welcome back'}</h2>
      {why && <p className="sub" style={{ margin: '-4px 0 14px' }}>{why}</p>}
      {mode === 'up' && <input className="input" autoFocus placeholder="Your name" aria-label="Your name" autoComplete="name" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} />}
      <input className="input" type="email" autoFocus={mode === 'in'} placeholder="Email" aria-label="Email" autoComplete="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} />
      <input className="input" type="password" placeholder={mode === 'up' ? 'Password (8+ characters)' : 'Password'} aria-label="Password" autoComplete={mode === 'up' ? 'new-password' : 'current-password'} value={f.password} onChange={e => setF({ ...f, password: e.target.value })} />
      {mode === 'up' && (
        <div className="fline" role="radiogroup" aria-label="Your colour">
          {Array.from({ length: 8 }, (_, i) => <button type="button" key={i} role="radio" aria-checked={f.color === i} className={'lab' + (f.color === i ? ' on' : '')} aria-label={`Colour ${i + 1}`} onClick={() => setF({ ...f, color: i })}><i style={{ background: lab(i) }} /></button>)}
        </div>
      )}
      {err && <p className="ai-err" role="alert">{err}</p>}
      <button className="btn primary wide" disabled={busy}>{busy ? 'One moment…' : mode === 'up' ? 'Create account' : 'Sign in'}</button>
      <button type="button" className="btn ghost wide" onClick={() => { setMode(mode === 'up' ? 'in' : 'up'); setErr('') }}>{mode === 'up' ? 'I already have an account' : 'Create a new account'}</button>
      <p className="ai-note">Only shared spaces leave this device</p>
    </form>
  )
}

export function AccountDialog() {
  const auth = useAuth()
  const close = () => setUI({ account: false })
  const [name, setName] = useState(auth?.user.name ?? '')
  return (
    <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
      <div className="dialog" role="dialog" aria-label="Account">
        {!auth ? <AccountForm onDone={close} why="Sign in to share spaces and keep your name in rooms." /> : (
          <div className="acct">
            <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginBottom: 12 }}><Avatar u={auth.user} size={44} /><div><b>{auth.user.name}</b><div className="sub" style={{ margin: 0 }}>{auth.user.email}</div></div></div>
            <input className="input" value={name} aria-label="Your name" onChange={e => setName(e.target.value)} onBlur={() => { if (name.trim() && name.trim() !== auth.user.name) updateMe({ name: name.trim() }).then(() => toast('Name updated')).catch(() => toast('Couldn’t update your name')) }} />
            <div className="fline" role="radiogroup" aria-label="Your colour">
              {Array.from({ length: 8 }, (_, i) => <button key={i} role="radio" aria-checked={auth.user.color === i} className={'lab' + (auth.user.color === i ? ' on' : '')} aria-label={`Colour ${i + 1}`} onClick={() => updateMe({ color: i }).catch(() => {})}><i style={{ background: lab(i) }} /></button>)}
            </div>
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
          : <p className="calm">Joining…</p>}
    </div></div>
  )
}

const ROLE_LABEL: Record<Role, string> = { owner: 'Owner', editor: 'Can edit', viewer: 'Can view' }

export function ShareDialog({ id }: { id: string }) {
  const s = useAppState()
  const auth = useAuth()
  useSync()
  const sp = s.spaces.find(x => x.id === id)
  const [busy, setBusy] = useState(false)
  const [link, setLink] = useState('')
  const [inviteRole, setInviteRole] = useState<'editor' | 'viewer'>('editor')
  useEffect(() => { if (sp?.shared) loadMembers(id) }, [id, sp?.shared])
  const close = () => setUI({ share: null })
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
            <button className="btn primary wide" disabled={busy} onClick={async () => { setBusy(true); try { await shareSpace(id); toast('Shared') } catch (e) { fail(e) } setBusy(false) }}>{busy ? 'Sharing…' : 'Share this space'}</button>
          </>
        ) : (
          <>
            <h2>Share “{sp.name}”</h2>
            {myRole !== 'viewer' && (
              <div className="invite">
                <select aria-label="Invite as" value={inviteRole} onChange={e => { setInviteRole(e.target.value as 'editor' | 'viewer'); setLink('') }}>
                  <option value="editor">Can edit</option><option value="viewer">Can view</option>
                </select>
                {link
                  ? <div className="row-c" style={{ justifyContent: 'stretch', flexWrap: 'nowrap' }}><input className="input" readOnly value={link} aria-label="Invite link" onFocus={e => e.target.select()} /><button className="btn primary" onClick={async () => { try { await navigator.clipboard.writeText(link); toast('Link copied') } catch { toast('Couldn’t copy') } }}>Copy</button></div>
                  : <button className="btn primary wide" onClick={async () => { try { setLink(await createInvite(id, inviteRole)) } catch (e) { fail(e) } }}>Create invite link</button>}
                <p className="ai-note">Link valid 7 days</p>
              </div>
            )}
            <h4>People</h4>
            <ul className="members">
              {membersOf(id).map((m: Member) => (
                <li key={m.id}>
                  <Avatar u={m} /><span className="who"><b>{m.name}{m.id === auth.user.id ? ' (you)' : ''}</b></span>
                  {myRole === 'owner' && m.id !== auth.user.id ? (
                    <>
                      <select aria-label={`Role for ${m.name}`} value={m.role} onChange={e => setMemberRole(id, m.id, e.target.value as Role).catch(fail)}>
                        {(['owner', 'editor', 'viewer'] as Role[]).map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                      </select>
                      <button className="icon" aria-label={`Remove ${m.name}`} onClick={() => removeMember(id, m.id).then(() => toast(`${m.name} removed`)).catch(fail)}><Icon n="x" s={15} /></button>
                    </>
                  ) : <span className="sub" style={{ margin: 0 }}>{ROLE_LABEL[m.role]}</span>}
                </li>
              ))}
            </ul>
            <div className="row-c" style={{ justifyContent: 'space-between', marginTop: 14 }}>
              <button className="btn ghost" onClick={() => { if (confirmLeave(sp.name)) leaveSpace(id).then(() => { close(); go('desk'); toast(`You left “${sp.name}”`) }).catch(fail) }}>Leave space</button>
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
  const st = sy.conn.status
  return (
    <span className="presence">
      {others.slice(0, 4).map(u => <Avatar key={u.id} u={u} ring />)}
      {others.length > 4 && <span className="more">+{others.length - 4}</span>}
      {st !== 'online' && <span className="sub" role="status" style={{ margin: 0 }} title="Changes are saved here and will sync when you reconnect.">{st === 'offline' ? 'Offline' : 'Reconnecting…'}</span>}
      {roleOf(id) === 'viewer' && <span className="badge">View only</span>}
    </span>
  )
}
