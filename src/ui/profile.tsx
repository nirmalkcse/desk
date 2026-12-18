/*
 * Your account as a place (docs/design-plan.md §9): the front door to get in, and a profile page that holds
 * everything about you in sections, each its own address. Signed in, Desk never asks who you are again.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, refreshMe, signOut, updateMe, useAuth, type Me } from '../lib/auth'
import { setPref, useAppState } from '../lib/store'
import { CHIMES, chimeNow, DONES, doneNow, feel, readySound, setChime, setDone, SWITCH, type Chime, type Done } from '../lib/feel'
import { play, prepare, setSpatial, spatialNow, type Spatial } from '../lib/sound'
import { seedPhoto, squarePhoto } from '../lib/photos'
import { AccountForm, Colours, Security } from './signin'
import { Avatar } from './account'
import { applySolid, goBack, solid } from './back'
import { RoomSetting } from './Post'
import { Tools } from './Tools'
import { Icon } from './bits'
import { go } from './route'
import { toast } from './ui'
import { switchTheme } from './daylight'
import { TONES, type ToneId } from '../lib/knock-sound'
import { knockSoundOn, ring, setKnockSound, setTone, tap, toneNow } from '../lib/knock-sound'
import { canPush, pushing, setPushing } from '../lib/push'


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


/** The sections of your account, each its own address (#me-<part>), so links and Back work. */
type Part = 'profile' | 'notifications' | 'appearance' | 'security' | 'apps' | 'server'
const PARTS: { k: Part; label: string; icon: string; says: string }[] = [
  { k: 'profile', label: 'Profile', icon: 'person', says: 'How you appear to the people you work with.' },
  { k: 'notifications', label: 'Notifications', icon: 'bell', says: 'When and how Desk reaches you, and when it waits.' },
  { k: 'appearance', label: 'Appearance', icon: 'sun', says: 'The lamp, the glass, and how Desk feels in your hands.' },
  { k: 'security', label: 'Sign-in and security', icon: 'lock', says: 'How you get in, where you’re signed in, and your data.' },
  { k: 'apps', label: 'Connected apps', icon: 'plug', says: 'Scripts, AI helpers and calendars that can reach your spaces.' },
  { k: 'server', label: 'This server', icon: 'server', says: 'The Desk server you’re signed in to.' },
]

/** A group of settings: one rounded panel, rows divided by hairlines. */
export const Group = ({ title, note, children }: { title?: string; note?: string; children: ReactNode }) => (
  <section className="ac-sec">{title && <h2>{title}</h2>}<div className="ac-group">{children}</div>{note && <p className="ac-note">{note}</p>}</section>
)

/** #me and #me-<part>: your account. Sections on the left, one at a time on the right; nothing shifts as you move. */
export function ProfilePage({ part: asked }: { part?: string }) {
  const auth = useAuth(), [me, setMe] = useState<Me | null>(null), [claimable, setClaimable] = useState(false)
  useEffect(() => { if (!auth) { go('signin'); return } void refreshMe().then(setMe, () => {}) }, [auth])
  useEffect(() => { if (me && !me.admin) void api<{ claimable: boolean }>('admin/claimable').then(r => setClaimable(r.claimable), () => {}) }, [me])
  const parts = PARTS.filter(p => p.k !== 'server' || me?.admin || claimable)
  const part = (parts.find(p => p.k === asked) ?? parts[0])
  useEffect(() => { document.querySelector('.ac-main')?.scrollIntoView({ block: 'nearest' }); scrollTo({ top: 0 }) }, [part.k])
  if (!auth) return null
  const u = auth.user
  return (
    <div className="page acct">
      <nav className="ac-nav" aria-label="Account">
        {parts.map(p => (
          <a key={p.k} href={`#me-${p.k}`} aria-current={p.k === part.k ? 'page' : undefined} className={p.k === 'profile' ? 'ac-you' : undefined} onClick={() => feel('tap')}>
            {p.k === 'profile' ? <><Avatar u={u} size={36} /><span><b>{u.name}</b><small>Profile</small></span></> : <><span className="ac-ic"><Icon n={p.icon} s={17} /></span>{p.label}</>}
          </a>
        ))}
        <button type="button" className="ac-out" onClick={() => { void signOut().then(() => { go('desk'); toast('Signed out') }) }}><span className="ac-ic"><Icon n="out" s={17} /></span>Sign out</button>
      </nav>
      <main className="ac-main" key={part.k}>
        <header className="ac-title"><h1>{part.label}</h1><p>{part.says}</p></header>
        {part.k === 'profile' && <Profile me={me} />}
        {part.k === 'notifications' && <Notifications />}
        {part.k === 'appearance' && <Appearance />}
        {part.k === 'security' && <Group><Security /></Group>}
        {part.k === 'apps' && <Group note="Each token works like a password for whatever you allow it. Remove one and it stops at once."><Tools /></Group>}
        {part.k === 'server' && <ServerPart admin={!!me?.admin} />}
      </main>
    </div>
  )
}

/** You: your photo and name first, then the rest of how people see you. */
function Profile({ me }: { me: Me | null }) {
  const auth = useAuth()!, u = auth.user, [name, setName] = useState(u.name), [busy, setBusy] = useState(false), pick = useRef<HTMLInputElement>(null)
  useEffect(() => { setName(u.name) }, [u.name])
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
  return <>
    <section className="ac-badge">
      <button type="button" className="badge-face" aria-label={u.photo ? 'Change your photo' : 'Add a photo'} onClick={() => pick.current?.click()} disabled={busy}>
        <Avatar u={u} size={80} /><span className="badge-cam"><Icon n="plus" s={13} /></span>
      </button>
      <input ref={pick} type="file" accept="image/png,image/jpeg,image/webp,image/heic,image/heif" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f) }} />
      <div className="badge-text">
        <b>{u.name}</b>
        <span>{u.email}{me && <em className={me.verified ? 'ok' : ''}>{me.verified ? 'Confirmed' : 'Not confirmed yet'}</em>}</span>
        <span className="badge-acts"><button type="button" className="btn sm" onClick={() => pick.current?.click()} disabled={busy}>{u.photo ? 'Change photo' : 'Add a photo'}</button>
          {u.photo && <button type="button" className="btn sm ghost" onClick={() => void removePhoto()}>Remove</button>}</span>
      </div>
    </section>
    <Group title="You">
      <label className="p-row"><span>Name<small>On cards, in rooms, and to the people you share with</small></span>
        <input className="input" value={name} autoComplete="name" aria-label="Your name" onChange={e => setName(e.target.value)}
          onBlur={() => { const n = name.trim(); if (n && n !== u.name) void updateMe({ name: n }).then(() => toast('Name updated'), () => toast('Couldn’t save the name')); else setName(u.name) }} /></label>
      <div className="p-row"><span>Colour<small>Behind your initials, and your cursor in shared notes</small></span><Colours value={u.color} pick={color => void updateMe({ color }).catch(() => {})} /></div>
    </Group>
    {me && me.orgs.length > 0 && <Group title="Organisations">
      {me.orgs.map(o => <a key={o.id} className="p-row link" href={`#org-${o.id}`}><span>{o.name}<small>{o.role[0].toUpperCase() + o.role.slice(1)}</small></span><Icon n="more" s={16} /></a>)}
    </Group>}
  </>
}

/** The lamp, the glass, and the feel. */
function Appearance() {
  const s = useAppState(), [isSolid, setSolid] = useState(solid), theme = s.prefs.theme
  return <>
    <Group title="Lamp">
      <div className="ac-lamps" role="radiogroup" aria-label="Lamp">
        {([['light', 'Light', 'sun'], ['dark', 'Dark', 'moon'], ['system', 'Automatic', 'desk']] as const).map(([k, l, ic]) => (
          <button key={k} type="button" role="radio" aria-checked={theme === k} className={'ac-lamp ' + k + (theme === k ? ' on' : '')} onClick={() => switchTheme(k)}>
            <i aria-hidden="true"><s /><s /><s /></i><span><Icon n={ic} s={14} />{l}</span>
          </button>))}
      </div>
      <label className="p-row"><span>Reduce transparency<small>Solid surfaces instead of frosted glass</small></span><input type="checkbox" role="switch" {...SWITCH} checked={isSolid} onChange={e => { try { localStorage.setItem('desk:solid', e.target.checked ? '1' : '0') } catch { /* private */ } setSolid(e.target.checked); applySolid(e.target.checked) }} /></label>
    </Group>
    <Group title="Feel">
      <label className="p-row"><span>Sounds<small>Real wood, paper, porcelain and pen for what you do, recorded, never synthesised</small></span><input type="checkbox" role="switch" {...SWITCH} checked={s.prefs.sound} onChange={e => { setPref('sound', e.target.checked); if (e.target.checked) { readySound(); setTimeout(() => feel('success'), 250) } }} /></label>
      {s.prefs.sound && <DonePick />}
      {s.prefs.sound && <ChimePick />}
      <SpatialPick />
      <a className="p-row link" href="#listen"><span>Listen to every sound<small>Each one, before and after, from left and right</small></span><Icon n="more" s={16} /></a>
      <label className="p-row"><span>Haptics<small>A small tap on phones that can</small></span><input type="checkbox" role="switch" {...SWITCH} checked={s.prefs.haptics !== false} onChange={e => setPref('haptics', e.target.checked)} /></label>
    </Group>
  </>
}

/** The sound when something works. */
function DonePick() {
  const [c, set] = useState<Done>(doneNow)
  return (
    <div className="p-row p-tones" role="radiogroup" aria-label="When something works"><span>When something works<small>Saved, sent, done</small></span>
      <div className="tones">{(Object.keys(DONES) as Done[]).map(k => (
        <div key={k} className={'tone' + (c === k ? ' on' : '')}>
          <button role="radio" aria-checked={c === k} className="tone-pick" onClick={() => { set(k); setDone(k); feel('success') }}><b>{DONES[k].name}</b><small>{DONES[k].says}</small></button>
        </div>))}</div></div>
  )
}

/** The sound when focus time is up. */
function ChimePick() {
  const [c, set] = useState<Chime>(chimeNow)
  return (
    <div className="p-row p-tones" role="radiogroup" aria-label="When time is up"><span>When time is up<small>The kitchen timer’s ding</small></span>
      <div className="tones">{(Object.keys(CHIMES) as Chime[]).map(k => (
        <div key={k} className={'tone' + (c === k ? ' on' : '')}>
          <button role="radio" aria-checked={c === k} className="tone-pick" onClick={() => { set(k); setChime(k); if (k !== 'piano') prepare('more'); feel('chime') }}><b>{CHIMES[k].name}</b><small>{CHIMES[k].says}</small></button>
        </div>))}</div></div>
  )
}

/** Headphones get sound from where it happens, through a measured human head; speakers get plain stereo. */
export function SpatialPick() {
  const [v, set] = useState<Spatial>(spatialNow)
  const pick = (x: Spatial) => { set(x); setSpatial(x); prepare('ui'); setTimeout(() => { play('tap', { az: -20 }); play('tap', { az: 20, delay: 0.32 }) }, 60) }
  return (
    <div className="p-row p-tones" role="radiogroup" aria-label="Listening on"><span>Listening on<small>With headphones, each sound comes from where it happens on screen</small></span>
      <div className="tones">{([['headphones', 'Headphones', 'Sound all around you'], ['speakers', 'Speakers', 'Plain stereo']] as const).map(([k, n, says]) => (
        <div key={k} className={'tone' + (v === k ? ' on' : '')}>
          <button role="radio" aria-checked={v === k} className="tone-pick" onClick={() => pick(k)}><b>{n}</b><small>{says}</small></button>
        </div>))}</div></div>
  )
}

/** The way to the admin pages, for whoever runs this server; or the way to claim it with the code from its log. */
function ServerPart({ admin }: { admin: boolean }) {
  const [code, setCode] = useState(''), [err, setErr] = useState('')
  if (admin) return <Group><a className="p-row link" href="#admin"><span>Server admin<small>People, who may join, setup checks and backups</small></span><Icon n="more" s={16} /></a></Group>
  return (
    <Group note="The code is printed in the server’s log when it starts, and works once.">
      <form className="p-claim" onSubmit={e => { e.preventDefault(); void api('admin/claim', 'POST', { code }).then(() => { feel('success'); toast('This server is yours to look after'); go('admin') }, () => setErr('That isn’t the code in the server’s log.')) }}>
        <p>Nobody looks after this server yet. If it’s yours, enter its setup code.</p>
        <span className="p-claim-row"><input className="input num" value={code} onChange={e => { setCode(e.target.value); setErr('') }} placeholder="XXXX-XXXX-XXXX" aria-label="Setup code" autoComplete="one-time-code" aria-invalid={!!err} />
          <button className="btn primary">Claim this server</button></span>
        {err && <small className="field-err" role="alert">{err}</small>}
      </form>
    </Group>
  )
}


/** When and how you're reached: Desk's own sound, notifications when it's closed, focus and quiet hours. */
function Notifications() {
  const [on, setOn] = useState(knockSoundOn), [tone, setT] = useState<ToneId>(toneNow), [away, setAway] = useState(false), [k, setK] = useState<{ quiet?: { from: string; to: string } | null; ring?: boolean } | null>(null)
  useEffect(() => { void pushing().then(setAway); void api<typeof k>('me/knocks').then(setK, () => setK({})) }, [])
  const save = (next: NonNullable<typeof k>) => { setK(next); void api('me/knocks', 'PATCH', { ...next, tz: new Date().getTimezoneOffset() }).catch(() => toast('Couldn’t save')) }
  const quiet = k?.quiet ?? null
  return (
    <>
    <Group title="Sound">
      <label className="p-row"><span>Knock sounds<small>When someone calls you into a room, or something is addressed to you</small></span><input type="checkbox" role="switch" {...SWITCH} checked={on} onChange={e => { setOn(e.target.checked); setKnockSound(e.target.checked) }} /></label>
      <div className="p-row p-tones" role="radiogroup" aria-label="Desk’s sound"><span>Desk’s sound<small>Real recordings of real objects. Each strike is a little different</small></span>
        <div className="tones">{(Object.keys(TONES) as ToneId[]).map(t => (
          <div key={t} className={'tone' + (tone === t ? ' on' : '')}>
            <button role="radio" aria-checked={tone === t} className="tone-pick" onClick={() => { setT(t); setTone(t); tap(t, true) }}><b>{TONES[t].name}</b><small>{TONES[t].says}</small></button>
            <button className="btn sm ghost" aria-label={`Hear ${TONES[t].name} as a call`} onClick={() => { ring(t, true, 1) }}>Call</button>
          </div>))}</div></div>
    </Group>
    <Group title="When Desk is closed">
      <label className="p-row"><span>Reach me when Desk is closed<small>{canPush() ? 'Through your browser’s own notifications, encrypted end to end. Your computer plays its usual sound then' : 'This browser can’t do this'}</small></span>
        <input type="checkbox" role="switch" {...SWITCH} disabled={!canPush()} checked={away} onChange={e => void setPushing(e.target.checked).then(v => { setAway(v); if (e.target.checked && !v) toast('Your browser said no; you can change it in its settings') })} /></label>
    </Group>
    <Group title="Focus and quiet">
      {!k && <div className="p-row ac-wait"><span>Focus and quiet hours<small>Need the Desk server</small></span></div>}
      {k && <>
        <label className="p-row"><span>Calls ring even while I focus<small>Otherwise a call waits for your break, like everything else</small></span><input type="checkbox" role="switch" {...SWITCH} checked={!!k.ring} onChange={e => save({ ...k, ring: e.target.checked })} /></label>
        <div className="p-row"><span>Quiet hours<small>Nothing reaches you, not even a call. It all waits for the morning</small></span>
          <span className="p-quiet">{quiet && <><input type="time" aria-label="Quiet from" value={quiet.from} onChange={e => save({ ...k, quiet: { ...quiet, from: e.target.value } })} /><span>to</span><input type="time" aria-label="Quiet until" value={quiet.to} onChange={e => save({ ...k, quiet: { ...quiet, to: e.target.value } })} /></>}
            <input type="checkbox" role="switch" {...SWITCH} aria-label="Quiet hours" checked={!!quiet} onChange={e => save({ ...k, quiet: e.target.checked ? { from: '22:00', to: '07:00' } : null })} /></span></div>
      </>}
    </Group>
    <Group title="Requests" note="People can ask things of you; when your desk is full, they choose which of their own requests should wait."><RoomSetting /></Group>
    </>
  )
}
