/*
 * Getting in, and keeping others out. The form shows only what this server offers: a password always,
 * a passkey if your browser has them, and other companies' sign-in if it's been set up.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, ApiError, AUTH_MESSAGE, enter, signOut, useAuth, type Session } from '../lib/auth'
import { feel } from '../lib/feel'
import { Icon, ago, lab, shake } from './bits'
import { Wordmark } from './Logo'
import { go } from './route'
import { toast } from './ui'
import { Wait } from './States'

export const why = (e: unknown) => AUTH_MESSAGE[e instanceof ApiError ? e.code : 'failed'] ?? AUTH_MESSAGE.failed
interface Ways { signup: 'open' | 'invite'; mail: boolean; ways: { id: string; name: string }[] }
let known: Ways | null = null
const useWays = () => { const [w, set] = useState(known); useEffect(() => { if (!known) void api<Ways>('auth/ways').then(x => { known = x; set(x) }, () => {}) }, []); return w }
const canPasskey = () => typeof PublicKeyCredential !== 'undefined' && isSecureContext
/** Where to go once signed in: kept through a trip to another company's page. */
const THEN = 'desk:then'
const keepPlace = () => { try { sessionStorage.setItem(THEN, location.hash.slice(1)) } catch { /* you'll land on your desk */ } }
const place = () => { try { const t = sessionStorage.getItem(THEN); sessionStorage.removeItem(THEN); return t && !/^(signed|signin)/.test(t) ? t : 'desk' } catch { return 'desk' } }

type Answer = Session | { need: 'code'; ticket: string }

/** Sign in or create an account. `why` explains what it's for (sharing, joining). */
export function AccountForm({ why: reason, onDone, start = 'up' }: { why?: string; onDone?: () => void; start?: 'in' | 'up' }) {
  const ways = useWays()
  const [mode, setMode] = useState<'in' | 'up' | 'forgot' | 'sent'>(start), [ticket, setTicket] = useState<string | null>(null), [code, setCode] = useState('')
  const [f, setF] = useState({ name: '', email: '', password: '', color: Math.floor(Math.random() * 8) }), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const box = useRef<HTMLFormElement>(null), [left, setLeft] = useState<{ email?: boolean; password?: boolean }>({})
  // Checked when you leave a field, never while you're still typing.
  const badEmail = !!left.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email.trim()), shortPass = mode === 'up' && !!left.password && f.password.length > 0 && f.password.length < 8
  const attempt = async (f: () => Promise<void>) => { setBusy(true); setErr(''); try { await f() } catch (e) { setErr(why(e)); shake(box.current) } setBusy(false) }
  const take = (a: Answer, hello: string) => { if ('need' in a) { setTicket(a.ticket); setCode(''); return } enter(a); feel('success'); toast(hello); onDone?.() }
  const submit = () => attempt(async () => {
    if (ticket) return take(await api<Answer>('auth/code', 'POST', { ticket, code }), 'Signed in')
    if (mode === 'forgot') { await api('auth/forgot', 'POST', { email: f.email.trim() }); return setMode('sent') }
    if (mode === 'up') take(await api<Answer>('auth/signup', 'POST', { name: f.name.trim(), email: f.email.trim(), password: f.password, color: f.color, invite: /^(join|team)-(.+)$/.exec(location.hash.slice(1))?.[2] }), `Welcome, ${f.name.trim().split(' ')[0]}`)
    else take(await api<Answer>('auth/login', 'POST', { email: f.email.trim(), password: f.password }), 'Signed in')
  })
  const passkey = () => attempt(async () => {
    const { options, ticket } = await api<{ options: never; ticket: string }>('auth/passkey/start', 'POST'), { startAuthentication } = await import('@simplewebauthn/browser')
    const response = await startAuthentication({ optionsJSON: options }).catch(() => { throw new ApiError(0, 'passkey-cancelled') })
    take(await api<Answer>('auth/passkey', 'POST', { ticket, response }), 'Signed in')
  })
  const up = mode === 'up', mail = f.email.trim(), [firm, setFirm] = useState<{ go?: string; name?: string; only?: boolean }>({})
  // An address at a company with its own sign-in is shown the way there.
  useEffect(() => { if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(mail)) { setFirm({}); return } let on = true; const t = setTimeout(() => void api<typeof firm>('auth/where', 'POST', { email: mail }).then(x => { if (on) setFirm(x) }, () => {}), 350); return () => { on = false; clearTimeout(t) } }, [mail])
  if (mode === 'sent') return <div className="acct"><Wordmark height={25} /><h2>Check your email</h2><p className="sub">If there’s an account for {f.email.trim()}, a link is on its way. It works once, for 45 minutes.</p><button className="btn ghost wide" onClick={() => setMode('in')}>Back</button></div>
  return (
    <form ref={box} className="acct" onSubmit={e => { e.preventDefault(); void submit() }}>
      <Wordmark height={25} />
      <h2>{ticket ? 'One more step' : mode === 'forgot' ? 'Forgot your password?' : up ? 'Create your account' : 'Welcome back'}</h2>
      {ticket ? <>
        <p className="sub">The six digits from your authenticator app, or one of your spare codes.</p>
        <input className="input num codebox" autoFocus inputMode="numeric" autoComplete="one-time-code" placeholder="000 000" aria-label="Code" value={code} onChange={e => setCode(e.target.value)} />
      </> : <>
        {reason && mode !== 'forgot' && <p className="sub">{reason}</p>}
        {mode !== 'forgot' && !!ways?.ways.length && <div className="ways">{ways.ways.map(w => <a key={w.id} className="btn wide" href={`./api/auth/sso/${w.id}`} onClick={keepPlace}>Continue with {w.name}</a>)}<span className="or">or</span></div>}
        {up && <input className="input" autoFocus placeholder="Your name" aria-label="Your name" autoComplete="name" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} />}
        <input className={'input' + (left.email && !badEmail && f.email ? ' ok' : '')} type="email" autoFocus={!up} placeholder="Email" aria-label="Email" autoComplete="email" aria-invalid={badEmail} aria-describedby={badEmail ? 'acct-email-err' : undefined} value={f.email} onChange={e => setF({ ...f, email: e.target.value })} onBlur={() => setLeft(l => ({ ...l, email: !!f.email }))} />
        {badEmail && <small className="field-err" id="acct-email-err">That doesn’t look like an email address yet.</small>}
        {mode !== 'forgot' && firm.go && <a className={'btn wide' + (firm.only ? ' primary' : '')} href={`./api/${firm.go}`} onClick={keepPlace}>Continue with {firm.name}</a>}
        {mode !== 'forgot' && !firm.only && <input className="input" type="password" placeholder={up ? 'Password (8+ characters)' : 'Password'} aria-label="Password" autoComplete={up ? 'new-password' : 'current-password'} aria-invalid={shortPass} aria-describedby={shortPass ? 'acct-pass-err' : undefined} value={f.password} onChange={e => setF({ ...f, password: e.target.value })} onBlur={() => setLeft(l => ({ ...l, password: true }))} />}
        {shortPass && <small className="field-err" id="acct-pass-err">At least 8 characters, so it’s hard to guess.</small>}
      </>}
      {err && <p className="ai-err" role="alert">{err}</p>}
      {!(firm.only && !ticket && mode !== 'forgot') && <button className="btn primary wide" disabled={busy}>{busy ? 'One moment…' : ticket ? 'Continue' : mode === 'forgot' ? 'Send me a link' : up ? 'Create account' : 'Sign in'}</button>}
      {!ticket && mode === 'in' && canPasskey() && <button type="button" className="btn wide" onClick={() => void passkey()} disabled={busy}><Icon n="keys" s={16} />Use a passkey</button>}
      <button type="button" className="btn ghost wide" onClick={() => { setTicket(null); setErr(''); setMode(up || mode === 'forgot' || ticket ? 'in' : 'up') }}>{ticket ? 'Start again' : mode === 'forgot' ? 'Back to sign in' : up ? 'I already have an account' : 'Create a new account'}</button>
      {mode === 'in' && !ticket && ways?.mail && <button type="button" className="linkish quiet centre" onClick={() => { setErr(''); setMode('forgot') }}>Forgot your password?</button>}
      {up && <p className="ai-note">Only shared spaces leave this device</p>}
    </form>
  )
}
export function Colours({ value, pick }: { value: number; pick: (n: number) => void }) {
  return <div className="fline" role="radiogroup" aria-label="Your colour">{Array.from({ length: 8 }, (_, i) => <button type="button" key={i} role="radio" aria-checked={value === i} className={'lab' + (value === i ? ' on' : '')} aria-label={`Colour ${i + 1}`} onClick={() => pick(i)}><i style={{ background: lab(i) }} /></button>)}</div>
}

// ---------- pages you arrive at from a link ----------

const Gate = ({ children }: { children: ReactNode }) => <div className="gate"><div className="dialog">{children}</div></div>
const FAILED: Record<string, string> = {
  'wrong-domain': 'That address isn’t at a domain this organisation owns. Ask whoever looks after Desk there.',
  expired: 'That took a while, or came from another window. Please try again.', cancelled: 'Nothing was changed.', off: 'This account has been switched off. Ask your administrator.', 'no-email': 'They didn’t share an email address, and Desk needs one.',
  'use-password': 'There’s already a Desk account with that email. Sign in with your password first.', 'invite-only': 'You need an invitation to join this Desk.', problem: 'The other side had a problem. Try again in a moment.', 'no-access': 'Your company hasn’t given you access to Desk.',
}
/** Back from Google, Microsoft or a company page. */
export function SignedPage({ hash }: { hash: string }) {
  const [err, setErr] = useState(hash.startsWith('signin-failed-') ? FAILED[hash.slice(14)] ?? FAILED.problem : ''), tried = useRef(false)
  useEffect(() => { if (err || tried.current) return; tried.current = true; api<Session>('auth/exchange', 'POST', { ticket: hash.slice(7) }).then(s => { enter(s); toast(`Hello, ${s.user.name.split(' ')[0]}`); go(place()) }, e => setErr(why(e))) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return <Gate>{err ? <><h2>Couldn’t sign in</h2><p className="sub">{err}</p><button className="btn" onClick={() => go('desk')}>Back to my desk</button></> : <Wait label="Signing you in" />}</Gate>
}
export function ResetPage({ token }: { token: string }) {
  const [v, setV] = useState(''), [err, setErr] = useState(''), [ticket, setTicket] = useState(''), box = useRef<HTMLFormElement>(null)
  const save = async () => { try { const a = await api<Answer>(ticket ? 'auth/code' : 'auth/reset', 'POST', ticket ? { ticket, code: v } : { token, password: v }); if ('need' in a) { setTicket(a.ticket); setV(''); return } enter(a); toast('Password changed'); go('desk') } catch (e) { setErr(why(e)); shake(box.current) } }
  return <Gate><form ref={box} className="acct" onSubmit={e => { e.preventDefault(); void save() }}><Wordmark height={25} /><h2>{ticket ? 'One more step' : 'Choose a new password'}</h2><p className="sub">{ticket ? 'The six digits from your authenticator app.' : 'You’ll be signed out everywhere else.'}</p>
    <input className="input" autoFocus key={ticket} type={ticket ? 'text' : 'password'} aria-label={ticket ? 'Code' : 'New password'} autoComplete={ticket ? 'one-time-code' : 'new-password'} placeholder={ticket ? '000 000' : '8+ characters'} value={v} onChange={e => setV(e.target.value)} />{err && <p className="ai-err" role="alert">{err}</p>}<button className="btn primary wide">Save</button></form></Gate>
}
export function VerifyPage({ token }: { token: string }) {
  const [said, setSaid] = useState('Confirming…'), tried = useRef(false)
  useEffect(() => { if (tried.current) return; tried.current = true; api('auth/verify', 'POST', { token }).then(() => { toast('Email confirmed'); go('desk') }, e => setSaid(why(e))) }, [token])
  return <Gate><p className="calm">{said}</p><button className="btn" onClick={() => go('desk')}>My desk</button></Gate>
}

// ---------- security, in your account ----------

interface Me { verified: boolean; twoStep: boolean; hasPassword: boolean }
interface Device { id: string; device: string; ip: string | null; via: string | null; seen: number; here: boolean }
interface Key { id: string; name: string; created: number; used: number | null }
/** Ask for the password again before anything serious. */
function Prove({ has, label, go: run, children, danger }: { has: boolean; label: string; go: (current: string) => Promise<void>; children?: ReactNode; danger?: boolean }) {
  const [v, setV] = useState(''), [err, setErr] = useState(''), box = useRef<HTMLFormElement>(null)
  return <form ref={box} className="prove" onSubmit={e => { e.preventDefault(); run(v).then(() => setV(''), x => { setErr(why(x)); shake(box.current) }) }}>{children}{has && <input className="input" type="password" autoComplete="current-password" placeholder="Your current password" aria-label="Your current password" value={v} onChange={e => setV(e.target.value)} />}{err && <p className="ai-err" role="alert">{err}</p>}<button className={'btn' + (danger ? ' danger' : ' primary')}>{label}</button></form>
}
export function Security() {
  const auth = useAuth(), [me, setMe] = useState<Me | null>(null), [devices, setDevices] = useState<Device[]>([]), [keys, setKeys] = useState<Key[]>([]), [open, setOpen] = useState<string | null>(null)
  const [setup, setSetup] = useState<{ key: string; ticket: string; qr: string } | null>(null), [code, setCode] = useState(''), [spare, setSpare] = useState<string[] | null>(null), [pass, setPass] = useState('')
  const load = () => { void api<Me>('me').then(setMe, () => {}); void api<Device[]>('me/sessions').then(setDevices, () => {}); void api<Key[]>('me/passkeys').then(setKeys, () => {}) }
  useEffect(load, [])
  if (!auth || !me) return <p className="sub">Offline. Security settings need the Desk server.</p>
  const toggle = (n: string) => setOpen(open === n ? null : n)
  const begin = async () => { const s = await api<{ key: string; ticket: string; uri: string }>('me/two-step/start', 'POST'), { renderSVG } = await import('uqr'); setSetup({ key: s.key, ticket: s.ticket, qr: renderSVG(s.uri, { border: 1 }) }); setCode(''); setOpen('two') }
  const addKey = async () => {
    try { const { options, ticket } = await api<{ options: never; ticket: string }>('me/passkeys/start', 'POST'), { startRegistration } = await import('@simplewebauthn/browser'); const response = await startRegistration({ optionsJSON: options }); await api('me/passkeys', 'POST', { ticket, response }); feel('success'); toast('Passkey added'); load() } catch (e) { if (e instanceof ApiError) toast(why(e)) }
  }
  const row = (n: string, t: string, d: ReactNode, act?: ReactNode) => <div className={'set' + (open === n ? ' open' : '')}><div><b>{t}</b><small>{d}</small></div>{act}</div>
  return (
    <section className="security">
      {row('pass', 'Password', me.hasPassword ? 'Set' : 'You sign in another way', me.hasPassword && <button className="btn" onClick={() => toggle('pass')}>Change</button>)}
      {open === 'pass' && <Prove has label="Change password" go={async current => { await api('me/password', 'POST', { current, password: pass }); setPass(''); setOpen(null); toast('Password changed. Other devices were signed out.'); load() }}><input className="input" type="password" autoComplete="new-password" placeholder="New password (8+ characters)" aria-label="New password" value={pass} onChange={e => setPass(e.target.value)} /></Prove>}
      {row('two', 'Two-step sign-in', me.twoStep ? 'On. A code from your phone as well as your password' : 'Off. Add a code from your phone', me.twoStep ? <button className="btn" onClick={() => toggle('two')}>Turn off</button> : <button className="btn" onClick={() => void begin()}>Turn on</button>)}
      {open === 'two' && me.twoStep && !spare && <Prove has={me.hasPassword} label="Turn off" go={async current => { await api('me/two-step/off', 'POST', { current }); setOpen(null); toast('Two-step sign-in is off'); load() }} />}
      {open === 'two' && setup && !me.twoStep && <div className="two"><span className="qr" dangerouslySetInnerHTML={{ __html: setup.qr }} /><div><p className="sub">Scan this with an authenticator app, then type the six digits it shows. Can’t scan? Enter <code>{setup.key.replace(/(.{4})/g, '$1 ')}</code></p>
        <Prove has={me.hasPassword} label="Turn on" go={async current => { const r = await api<{ codes: string[] }>('me/two-step', 'POST', { ticket: setup.ticket, code, current }); setSpare(r.codes); setSetup(null); feel('success'); load() }}><input className="input num codebox" inputMode="numeric" placeholder="000 000" aria-label="Code" value={code} onChange={e => setCode(e.target.value)} /></Prove></div></div>}
      {spare && <div className="spare"><p><b>Keep these somewhere safe.</b> Each gets you in once if you lose your phone. They won’t be shown again.</p><ul>{spare.map(c => <li key={c} className="num">{c}</li>)}</ul><div className="row-c"><button className="btn" onClick={() => { void navigator.clipboard.writeText(spare.join('\n')).then(() => toast('Copied')) }}>Copy</button><button className="btn primary" onClick={() => { setSpare(null); setOpen(null) }}>I’ve kept them</button></div></div>}
      {canPasskey() && <>{row('keys', 'Passkeys', keys.length ? `${keys.length} added` : 'Sign in with your fingerprint, face or a security key', <button className="btn" onClick={() => void addKey()}>Add</button>)}
        {keys.length > 0 && <ul className="devices">{keys.map(k => <li key={k.id}><span>{k.name}<small>{k.used ? `Used ${ago(k.used)}` : `Added ${ago(k.created)}`}</small></span><button className="icon" aria-label={`Remove ${k.name}`} onClick={() => void api(`me/passkeys/${encodeURIComponent(k.id)}`, 'DELETE').then(load)}><Icon n="x" s={14} /></button></li>)}</ul>}</>}
      {row('dev', 'Where you’re signed in', `${devices.length} ${devices.length === 1 ? 'place' : 'places'}`, devices.length > 1 && <button className="btn" onClick={() => void api('me/sessions/others', 'DELETE').then(() => { toast('Signed out everywhere else'); load() })}>Sign out others</button>)}
      <ul className="devices">{devices.map(d => <li key={d.id}><span>{d.device}{d.here && <em>This one</em>}<small>{[d.via && `With ${d.via}`, d.here ? 'Now' : ago(d.seen), d.ip].filter(Boolean).join(' · ')}</small></span>{!d.here && <button className="icon" aria-label={`Sign out ${d.device}`} onClick={() => void api(`me/sessions/${d.id}`, 'DELETE').then(load)}><Icon n="x" s={14} /></button>}</li>)}</ul>
      {row('data', 'Your data', 'Everything the server keeps about you', <button className="btn" onClick={() => void api<object>('me/export').then(x => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(x, null, 2)], { type: 'application/json' })); a.download = 'desk-account.json'; a.click(); URL.revokeObjectURL(a.href) })}>Download</button>)}
      {row('bye', 'Delete account', 'What’s on this device stays', <button className="btn" onClick={() => toggle('bye')}>Delete…</button>)}
      {open === 'bye' && <Prove has={me.hasPassword} danger label="Delete my account for good" go={async current => { await api('me/delete', 'POST', { current }); await signOut(); toast('Account deleted'); go('desk') }}><p className="sub">This can’t be undone. Spaces only you own are deleted from the server; what you shared with others stays with them.</p></Prove>}
    </section>
  )
}
