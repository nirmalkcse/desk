/*
 * Your account as a place (docs/design-plan.md §9): the front door to get in, and a profile page that holds
 * everything about you, with your badge at the top. Signed in, Desk never asks who you are again.
 */
import { useEffect, useRef, useState } from 'react'
import { api, refreshMe, signOut, updateMe, useAuth, type Me } from '../lib/auth'
import { setPref, useAppState } from '../lib/store'
import { feel, SWITCH } from '../lib/feel'
import { seedPhoto, squarePhoto } from '../lib/photos'
import { AccountForm, Colours, Security } from './signin'
import { Avatar } from './account'
import { RoomSetting } from './Post'
import { Tools } from './Tools'
import { Icon } from './bits'
import { go } from './route'
import { toast } from './ui'
import { switchTheme } from './daylight'
import { TONES, type ToneId } from '../lib/tones'
import { knockSoundOn, ring, setKnockSound, setTone, tap, toneNow } from '../lib/knock-sound'
import { canPush, pushing, setPushing } from '../lib/push'

/** Where to go once you're in: the page you came from. */
export const rememberBack = (route: string) => { if (!/^(signin|me|admin)$/.test(route)) try { sessionStorage.setItem('desk:back', route) } catch { /* private mode */ } }
const back = () => { try { return sessionStorage.getItem('desk:back') || 'desk' } catch { return 'desk' } }
/** Back to where you were, unless you've already gone somewhere else meanwhile. */
const goBack = () => { if (location.hash === '#signin') go(back()) }

/** #signin: the front door. A page of its own, not a box over something else. */
export function FrontDoor() {
  const auth = useAuth()
  useEffect(() => { if (auth) goBack() }, [auth])
  return (
    <div className="page read front">
      <AccountForm onDone={goBack} why="Share spaces, join your team, and pick up where you left off on any device." />
    </div>
  )
}

/** Reduce transparency: solid surfaces instead of frosted glass, everywhere (Safari and Firefox don't pass on the system setting). */
export const solid = () => { try { return localStorage.getItem('desk:solid') === '1' } catch { return false } }
export const applySolid = (on = solid()) => document.documentElement.classList.toggle('solid', on)

/** #me: your profile. Your badge, then everything about you, one section at a time. */
export function ProfilePage() {
  const auth = useAuth(), s = useAppState(), [me, setMe] = useState<Me | null>(null), [name, setName] = useState(auth?.user.name ?? ''), [busy, setBusy] = useState(false), [isSolid, setSolid] = useState(solid)
  const pick = useRef<HTMLInputElement>(null)
  useEffect(() => { if (!auth) { go('signin'); return } void refreshMe().then(setMe, () => {}) }, [auth])
  useEffect(() => { setName(auth?.user.name ?? '') }, [auth?.user.name])
  if (!auth) return null
  const u = auth.user
  const upload = async (f: File) => {
    setBusy(true)
    try {
      const blob = await squarePhoto(f)
      const r = await fetch(`./api/me/photo`, { method: 'POST', headers: { authorization: `Bearer ${auth.token}`, 'content-type': blob.type }, body: blob })
      if (!r.ok) throw new Error(r.status === 413 ? 'That photo is too large, even made smaller' : 'That file isn’t a photo Desk can use')
      const { photo } = await r.json() as { photo: string }; seedPhoto(u.id, photo, blob); await refreshMe(); feel('success'); toast('Photo updated')
    } catch (e) { toast(e instanceof Error ? e.message : 'Couldn’t change the photo') }
    setBusy(false)
  }
  const removePhoto = async () => { await api('me/photo', 'DELETE'); await refreshMe(); toast('Photo removed') }
  const theme = s.prefs.theme
  return (
    <div className="page read profile">
      <header className="p-badge">
        <button type="button" className="badge-face" aria-label={u.photo ? 'Change your photo' : 'Add a photo'} onClick={() => pick.current?.click()} disabled={busy}>
          <Avatar u={u} size={88} /><span className="badge-cam"><Icon n="plus" s={14} /></span>
        </button>
        <input ref={pick} type="file" accept="image/png,image/jpeg,image/webp,image/heic,image/heif" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f) }} />
        <div className="badge-text">
          <h1>{u.name}</h1>
          <p>{u.email}{me && !me.verified && <span className="badge-note"> · not confirmed yet</span>}</p>
          {u.photo && <button type="button" className="linkish" onClick={() => void removePhoto()}>Remove photo</button>}
        </div>
      </header>

      <section className="p-sec" aria-labelledby="p-you"><h2 id="p-you">You</h2>
        <label className="p-row"><span>Name<small>How you appear on cards, in rooms and to the people you share with</small></span>
          <input className="input" value={name} autoComplete="name" aria-label="Your name" onChange={e => setName(e.target.value)}
            onBlur={() => { const n = name.trim(); if (n && n !== u.name) void updateMe({ name: n }).then(() => toast('Name updated'), () => toast('Couldn’t save the name')); else setName(u.name) }} /></label>
        <div className="p-row"><span>Colour<small>Behind your initials, and your cursor in shared notes</small></span><Colours value={u.color} pick={color => void updateMe({ color }).catch(() => {})} /></div>
        {me && me.orgs.length > 0 && <div className="p-row"><span>Organisations</span><ul className="p-orgs">{me.orgs.map(o => <li key={o.id}><a href={`#org-${o.id}`}>{o.name}</a><small>{o.role}</small></li>)}</ul></div>}
      </section>

      <section className="p-sec" aria-labelledby="p-feel"><h2 id="p-feel">Appearance and feel</h2>
        <div className="p-row"><span>Lamp</span>
          <div className="seg" role="radiogroup" aria-label="Lamp">{([['light', 'Light'], ['dark', 'Dark'], ['system', 'Follow the system']] as const).map(([k, l]) => <button key={k} role="radio" aria-checked={theme === k} className={theme === k ? 'on' : ''} onClick={() => switchTheme(k)}>{l}</button>)}</div></div>
        <label className="p-row"><span>Sounds<small>Quiet paper and pencil sounds for what you do</small></span><input type="checkbox" role="switch" {...SWITCH} checked={s.prefs.sound} onChange={e => setPref('sound', e.target.checked)} /></label>
        <label className="p-row"><span>Haptics<small>A small tap on phones that can</small></span><input type="checkbox" role="switch" {...SWITCH} checked={s.prefs.haptics !== false} onChange={e => setPref('haptics', e.target.checked)} /></label>
        <label className="p-row"><span>Reduce transparency<small>Solid surfaces instead of frosted glass</small></span><input type="checkbox" role="switch" {...SWITCH} checked={isSolid} onChange={e => { try { localStorage.setItem('desk:solid', e.target.checked ? '1' : '0') } catch { /* private */ } setSolid(e.target.checked); applySolid(e.target.checked) }} /></label>
      </section>

      <Notifications />
      <section className="p-sec" aria-labelledby="p-room"><h2 id="p-room">Your desk</h2><RoomSetting /></section>
      <section className="p-sec" aria-labelledby="p-apps"><h2 id="p-apps">Connected apps</h2><Tools /></section>
      <section className="p-sec" aria-labelledby="p-safe"><h2 id="p-safe">Sign-in, security and your data</h2><Security /></section>
      <ServerRow admin={!!me?.admin} />

      <button className="btn wide p-out" onClick={() => { void signOut().then(() => { go('desk'); toast('Signed out') }) }}>Sign out</button>
    </div>
  )
}

/** The way to the admin pages, for whoever runs this server; or the way to claim it with the code from its log. */
function ServerRow({ admin }: { admin: boolean }) {
  const [claimable, setClaimable] = useState(false), [code, setCode] = useState(''), [err, setErr] = useState('')
  useEffect(() => { if (!admin) void api<{ claimable: boolean }>('admin/claimable').then(r => setClaimable(r.claimable), () => {}) }, [admin])
  if (admin) return <section className="p-sec"><h2>This server</h2><a className="p-row link" href="#admin"><span>Server admin<small>People, who may join, setup checks and backups</small></span><Icon n="more" s={16} /></a></section>
  if (!claimable) return null
  return (
    <section className="p-sec"><h2>This server</h2>
      <form className="p-claim" onSubmit={e => { e.preventDefault(); void api('admin/claim', 'POST', { code }).then(() => { feel('success'); toast('This server is yours to look after'); go('admin') }, () => setErr('That isn’t the code in the server’s log.')) }}>
        <p>Nobody looks after this server yet. If it’s yours, enter the setup code printed in its log.</p>
        <input className="input num" value={code} onChange={e => { setCode(e.target.value); setErr('') }} placeholder="XXXX-XXXX-XXXX" aria-label="Setup code" autoComplete="one-time-code" aria-invalid={!!err} />
        {err && <small className="field-err" role="alert">{err}</small>}
        <button className="btn primary">Claim this server</button>
      </form>
    </section>
  )
}


/** When and how you're reached: Desk's own sound, notifications when it's closed, focus and quiet hours. */
function Notifications() {
  const [on, setOn] = useState(knockSoundOn), [tone, setT] = useState<ToneId>(toneNow), [away, setAway] = useState(false), [k, setK] = useState<{ quiet?: { from: string; to: string } | null; ring?: boolean } | null>(null)
  useEffect(() => { void pushing().then(setAway); void api<typeof k>('me/knocks').then(setK, () => setK({})) }, [])
  const save = (next: NonNullable<typeof k>) => { setK(next); void api('me/knocks', 'PATCH', { ...next, tz: new Date().getTimezoneOffset() }).catch(() => toast('Couldn’t save')) }
  const quiet = k?.quiet ?? null
  return (
    <section className="p-sec" aria-labelledby="p-knock"><h2 id="p-knock">Notifications</h2>
      <label className="p-row"><span>Knock sounds<small>When someone calls you into a room, or something is addressed to you</small></span><input type="checkbox" role="switch" {...SWITCH} checked={on} onChange={e => { setOn(e.target.checked); setKnockSound(e.target.checked) }} /></label>
      <div className="p-row p-tones" role="radiogroup" aria-label="Desk’s sound"><span>Desk’s sound<small>Struck objects, not synthesised. Each strike is a little different</small></span>
        <div className="tones">{(Object.keys(TONES) as ToneId[]).map(t => (
          <div key={t} className={'tone' + (tone === t ? ' on' : '')}>
            <button role="radio" aria-checked={tone === t} className="tone-pick" onClick={() => { setT(t); setTone(t); tap(t, true) }}><b>{TONES[t].name}</b><small>{TONES[t].says}</small></button>
            <button className="btn sm ghost" aria-label={`Hear ${TONES[t].name} as a call`} onClick={() => { const stop = ring(t, true); stop() }}>Call</button>
          </div>))}</div></div>
      <label className="p-row"><span>Reach me when Desk is closed<small>{canPush() ? 'Through your browser’s own notifications, encrypted end to end. Your computer plays its usual sound then' : 'This browser can’t do this'}</small></span>
        <input type="checkbox" role="switch" {...SWITCH} disabled={!canPush()} checked={away} onChange={e => void setPushing(e.target.checked).then(v => { setAway(v); if (e.target.checked && !v) toast('Your browser said no; you can change it in its settings') })} /></label>
      {k && <>
        <label className="p-row"><span>Calls ring even while I focus<small>Otherwise a call waits for your break, like everything else</small></span><input type="checkbox" role="switch" {...SWITCH} checked={!!k.ring} onChange={e => save({ ...k, ring: e.target.checked })} /></label>
        <div className="p-row"><span>Quiet hours<small>Nothing reaches you, not even a call. It all waits for the morning</small></span>
          <span className="p-quiet">{quiet && <><input type="time" aria-label="Quiet from" value={quiet.from} onChange={e => save({ ...k, quiet: { ...quiet, from: e.target.value } })} /><span>to</span><input type="time" aria-label="Quiet until" value={quiet.to} onChange={e => save({ ...k, quiet: { ...quiet, to: e.target.value } })} /></>}
            <input type="checkbox" role="switch" {...SWITCH} aria-label="Quiet hours" checked={!!quiet} onChange={e => save({ ...k, quiet: e.target.checked ? { from: '22:00', to: '07:00' } : null })} /></span></div>
      </>}
    </section>
  )
}
