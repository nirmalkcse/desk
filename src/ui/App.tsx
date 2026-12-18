import type { ComponentType, CSSProperties } from 'react'
import { Safe } from './Safe'
import { ConnectPage } from './Connect'
import { InboxPage } from './Post'
import { ViewBar } from './ViewBar'
import { OrgPage, TeamPage } from './org'
import { ResetPage, SignedPage, VerifyPage } from './signin'
import { NextLine } from './NextLine'
import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { archiveSpace, removeCards, cardsOf, countOf, hasSample, loadSample, linkRoom, setSpaceMode, newRoomId, redo, rememberRoom, setPref, undo, updateSpace, useAppState } from '../lib/store'
import { feel } from '../lib/feel'
import type { View } from '../lib/types'
import { Board } from './Board'
import { CardSheet } from './CardSheet'
import { CommandMenu } from './CommandMenu'
import { Dock } from './Dock'
import { Rail } from './Rail'
import { IconPick } from './IconPick'
import { Desk, Drawer, ListView, Logbook } from './views'
import { Backlog, Insights } from './agile'
import { CalendarView } from './more'
import { AiDialog } from './ai'
import { JoinPage, ShareDialog, SpacePresence } from './account'
import { flipLamp, isDark } from './daylight'
import { NotesHand, StuckNotes } from './notes'
import { Icon } from './bits'
import { closeCard, dismiss, getUI, setUI, toast, useUI } from './ui'
import { go, useRoute } from './route'
import { Menu } from './ViewBar'
import { FieldsDialog } from './Fields'
import { touchRecent } from '../lib/recent'
import { api, getAuth, useAuth } from '../lib/auth'
import { useWays } from '../lib/ways'
import { Door } from './Door'
import { Wait } from './States'
import { rememberBack } from './back'
import { examplesIn, forgetExamples, useExamples } from '../lib/examples'
import { saveMine, shareTemplate, templateFrom } from '../lib/templates'
import { orgOf } from '../lib/sync'
import { SWITCH } from '../lib/feel'
import { KnockSlips } from './Knock'
import { animate, projectedProgress, SPRINGS, VelocityTracker } from '../lib/physics'


/** Views appear as they become useful (progressive disclosure). */
function viewsFor(s: ReturnType<typeof useAppState>, id: string): View[] {
  const sp = s.spaces.find(x => x.id === id)
  const v: View[] = ['board', 'list']
  if (sp?.mode === 'team' || countOf(s, id).all >= 10 || cardsOf(s, id).some(c => c.due)) v.push('table', 'calendar', 'timeline')
  if (sp?.mode === 'team' || s.things.some(t => t.spaceId === id && (t.type === 'goal' || t.type === 'decision'))) v.push('overview')
  if (sp?.mode === 'team' || s.things.some(t => t.spaceId === id && t.type === 'doc')) v.push('docs')
  if (sp?.mode === 'team') v.push('backlog', 'insights')
  return v
}

const BARS = new Set<View>(['board', 'list', 'table', 'timeline', 'calendar'])
const DocPage = lazy(() => import('./DocPage')), DocList = lazy(() => import('./DocPage').then(m => ({ default: m.DocList })))
const RoomPage = lazy(() => import('../rooms/RoomPage'))
// Pages most visits never open, and the call and music machinery (room sessions, Yjs, WebRTC), load when needed,
// or quietly once the first screen is up, so the first screen comes sooner.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const named = <T,>(p: Promise<T>, k: keyof T) => p.then(m => ({ default: m[k] as unknown as ComponentType<any> }))
const AskPage = lazy(() => named(import('./Forms'), 'AskPage')), FormPage = lazy(() => named(import('./Forms'), 'FormPage'))
const StatusPage = lazy(() => named(import('./Status'), 'StatusPage')), Timeline = lazy(() => named(import('./Timeline'), 'Timeline')), Overview = lazy(() => named(import('./Overview'), 'Overview'))
const TableView = lazy(() => named(import('./Table'), 'TableView')), ImportExport = lazy(() => named(import('./ImportExport'), 'ImportExport'))
const ProfilePage = lazy(() => named(import('./profile'), 'ProfilePage')), AdminPage = lazy(() => named(import('./AdminPage'), 'AdminPage')), ListenPage = lazy(() => named(import('./Listen'), 'ListenPage'))
const CallBar = lazy(() => named(import('../rooms/CallBar'), 'CallBar')), SpaceCall = lazy(() => named(import('../rooms/CallBar'), 'SpaceCall')), FloatingPlayer = lazy(() => named(import('../rooms/Music'), 'FloatingPlayer'))
const warm = () => { void import('../rooms/CallBar'); void import('../rooms/Music') }
if (typeof window !== 'undefined') ('requestIdleCallback' in window ? requestIdleCallback(warm, { timeout: 4000 }) : setTimeout(warm, 2500))

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))
const KONAMI = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a']

function useGlobalKeys(wave: () => void) {
  useEffect(() => {
    let k = 0, g = 0
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
      k = key === KONAMI[k] ? k + 1 : key === KONAMI[0] ? 1 : 0
      if (k === KONAMI.length) { k = 0; wave() }
      if (mod && key === 'k') { e.preventDefault(); setUI({ cmd: !getUI().cmd }); return }
      if (e.key === 'Escape') {
        const u = getUI()
        if (u.keys) setUI({ keys: false })
        else if (u.cmd) return
        else if (typing(e.target)) (e.target as HTMLElement).blur()
        else if (u.card) closeCard()
        else if (u.side) setUI({ side: false })
        return
      }
      if (typing(e.target) || getUI().cmd) return
      if (mod && key === 'z') { e.preventDefault(); const ok = e.shiftKey ? redo() : undo(); toast(ok ? (e.shiftKey ? 'Redone' : 'Undone') : 'Nothing to ' + (e.shiftKey ? 'redo' : 'undo'), undefined, 1800); return }
      if (mod || e.altKey) return
      if (g && Date.now() - g < 900) {
        g = 0
        if (key === 'd') return go('desk')
        if (key === 'l') return go('logbook')
      }
      if (key === 'l') { flipLamp(); return }
      if (key === 'g') { g = Date.now(); return }
      if (key === 'n' || key === 'c') { e.preventDefault(); dispatchEvent(new Event('desk:quickadd')) }
      if (key === '?') setUI({ keys: true })
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [wave])
}

function SpaceHeader({ id }: { id: string }) {
  const s = useAppState()
  const sp = s.spaces.find(x => x.id === id)!
  const views = viewsFor(s, id)
  const view: View = views.includes(s.prefs.views[id] ?? 'board') ? s.prefs.views[id] ?? 'board' : 'board'
  const setView = (v: View) => setPref('views', { ...s.prefs.views, [id]: v })
  const team = sp.mode === 'team'
  const { all, done: doneN } = countOf(s, id)
  const LABEL: Record<View, [string, string]> = { board: ['Board', 'board'], list: ['List', 'list'], table: ['Table', 'keys'], calendar: ['Calendar', 'cal'], timeline: ['Timeline', 'sliders'], overview: ['Overview', 'smile'], docs: ['Documents', 'note'], backlog: ['Backlog', 'inbox'], insights: ['Insights', 'checks'] }
  return (
    <>
      <IconPick sp={sp} />
      <input className="top-title" aria-label="Space name" value={sp.name} size={Math.max(4, sp.name.length)}
        onChange={e => updateSpace(id, { name: e.target.value })}
        onBlur={e => { if (!e.target.value.trim()) updateSpace(id, { name: 'Untitled space' }) }}
 />
      <div className="seg" role="tablist" aria-label="View">
        {views.map(v => {
          // Every tab keeps its name; when there isn't room, the row slides sideways instead of hiding words.
          return <button key={v} role="tab" aria-selected={view === v} aria-label={LABEL[v][0]} className={view === v ? 'on' : ''} onClick={() => setView(v)}><Icon n={LABEL[v][1]} s={15} /><span>{LABEL[v][0]}</span></button>
        })}
      </div>
      <span className="grow" />
      {sp.shared && <SpacePresence id={id} />}
      <Suspense fallback={null}><SpaceCall id={id} /></Suspense>
      <button className="btn share-btn" onClick={() => setUI({ share: id })}><Icon n="space" s={15} /><span>{sp.shared ? 'People' : 'Share'}</span></button>
      <SpaceMore id={id} team={team} undo={undo} />
      <div className="space-progress" role="img" aria-label={`${doneN} of ${all} cards done`} title={`${doneN} of ${all} done`}><i style={{ transform: `scaleX(${all ? doneN / all : 0})` }} /></div>
    </>
  )
}

/** A template's example cards: say what they are, and clear them in one go (or keep them as real work). */
function ExamplesBar({ id }: { id: string }) {
  const s = useAppState(); useExamples()
  const ids = examplesIn(s, id); if (!ids.length) return null
  return (
    <div className="examples-bar" role="note">
      <span>{ids.length === 1 ? 'One card here is an example' : `${ids.length} cards here are examples`}, to show what this space is for.</span>
      <button className="btn sm" onClick={() => { removeCards(ids); forgetExamples(id); feel('tap'); toast('Examples cleared', undo) }}>Clear the examples</button>
      <button className="btn sm ghost" onClick={() => { forgetExamples(id); toast('Kept as real cards') }}>Keep them</button>
    </div>
  )
}

/** Everything a space can do that isn't the one thing you came for, in one place. */
function SpaceMore({ id, team, undo }: { id: string; team: boolean; undo: () => void }) {
  const s = useAppState(), sp = s.spaces.find(x => x.id === id), [fields, setFields] = useState(false), [saving, setSaving] = useState(false)
  const [muted, setMuted] = useState<number | null | undefined>(undefined) // until (0 for good), null when not muted, undefined while unknown
  useEffect(() => { if (sp?.shared && getAuth()) void api<{ muted?: Record<string, number> }>('me/knocks').then(k => { const t = k.muted?.[id]; setMuted(t === undefined || (t && t < Date.now()) ? null : t) }, () => {}) }, [id, sp?.shared])
  const mute = (until: number | null) => void api('me/knocks', 'PATCH', { mute: { space: id, until } }).then(() => { setMuted(until); toast(until === null ? 'You’ll hear from this space again' : until === 0 ? 'Muted until you turn it back on' : `Muted until ${new Date(until).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`) }, () => toast('Couldn’t change that'))
  if (!sp) return null
  return <>
    <Menu name="More" label={<Icon n="more" s={17} />}>{close => <div className="pick list more-menu">
      <button role="menuitemcheckbox" aria-checked={team} onClick={() => { setSpaceMode(id, team ? 'simple' : 'team'); toast(team ? 'Team tools off' : 'Team tools on', undo); close() }}><Icon n="sliders" s={15} />Team tools<span className="grow" />{team && <Icon n="checks" s={14} />}</button>
      <button role="menuitem" onClick={() => { let rid = sp.roomId; if (!rid) { rid = newRoomId(); linkRoom(id, rid) } rememberRoom(rid, sp.name); go(`room-${rid}`); close() }}><Icon n="sound" s={15} />Room</button>
      <button role="menuitem" onClick={() => { setFields(true); close() }}><Icon n="keys" s={15} />Fields</button>
      <button role="menuitem" onClick={() => { setSaving(true); close() }}><Icon n="board" s={15} />Save as a template</button>
      {muted !== undefined && <><hr />{muted !== null
        ? <button role="menuitem" onClick={() => { mute(null); close() }}><Icon n="sound" s={15} />Unmute this space</button>
        : <>{([['Mute for a day', 86400_000], ['Mute for a week', 7 * 86400_000], ['Mute until I turn it back on', 0]] as const).map(([l, ms]) =>
          <button key={l} role="menuitem" onClick={() => { mute(ms ? Date.now() + ms : 0); close() }}><Icon n="sound" s={15} />{l}</button>)}</>}</>}
      <hr />
      <button role="menuitem" onClick={() => { archiveSpace(id); go('desk'); toast('Archived', undo); close() }}><Icon n="archive" s={15} />Archive space</button>
    </div>}</Menu>
    {fields && <FieldsDialog spaceId={id} close={() => setFields(false)} />}
    {saving && <SaveTemplate id={id} close={() => setSaving(false)} />}
  </>
}

/** Keep a space's shape as a template: on this device, or shared with its organisation by an admin. */
function SaveTemplate({ id, close }: { id: string; close: () => void }) {
  const s = useAppState(), sp = s.spaces.find(x => x.id === id), org = orgOf(id), canShare = !!org && (org.role === 'owner' || org.role === 'admin')
  const [name, setName] = useState(sp?.name ?? ''), [cards, setCards] = useState(true), [share, setShare] = useState(false), [busy, setBusy] = useState(false)
  if (!sp) return null
  const save = async () => {
    setBusy(true); const t = templateFrom(s, id, name, cards)
    try { if (share && org) { await shareTemplate(org.id, t); toast(`“${t.name}” is shared with ${org.name}`) } else { saveMine(t); toast(`“${t.name}” is saved. It’s there next time you make a space`) } feel('success'); close() }
    catch { toast('Couldn’t save the template') } setBusy(false)
  }
  return (
    <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
      <form className="dialog save-tpl" role="dialog" aria-label="Save as a template" onSubmit={e => { e.preventDefault(); void save() }}>
        <h2>Save as a template</h2>
        <p className="sub">Its columns, fields and the view it opens on, ready for the next space like it.</p>
        <input className="input" autoFocus value={name} onChange={e => setName(e.target.value)} aria-label="Template name" placeholder="Template name" />
        <label className="ns-sw"><span>Include its cards as examples<small>Up to 20, marked as examples in each new space</small></span><input type="checkbox" role="switch" {...SWITCH} checked={cards} onChange={e => setCards(e.target.checked)} /></label>
        {canShare && <label className="ns-sw"><span>Share with {org!.name}<small>Everyone in it sees this template when they make a space</small></span><input type="checkbox" role="switch" {...SWITCH} checked={share} onChange={e => setShare(e.target.checked)} /></label>}
        <div className="row-c end"><button type="button" className="btn ghost" onClick={close}>Cancel</button><button className="btn primary" disabled={busy}>Save template</button></div>
      </form>
    </div>
  )
}

/** A slip is a receipt: swipe it sideways and it tears away (a flick is enough; a nudge springs back). */
function tearAway(e: React.PointerEvent<HTMLElement>, gone: () => void) {
  if ((e.target as HTMLElement).closest('button') || e.button > 0) return
  const el = e.currentTarget, x0 = e.clientX, v = new VelocityTracker(); let dx = 0, on = false
  const move = (m: PointerEvent) => { dx = m.clientX - x0; if (!on && Math.abs(dx) < 6) return; on = true; v.add(dx, m.timeStamp); el.style.translate = `${dx}px 0`; el.style.rotate = `${dx / 40}deg`; el.style.opacity = String(Math.max(0.2, 1 - Math.abs(dx) / 300)) }
  const up = (u: PointerEvent) => {
    removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); if (!on) return
    const speed = v.velocity(u.timeStamp), w = el.getBoundingClientRect().width
    if (Math.abs(projectedProgress(dx, speed, w * 0.6)) > 0.5) { feel('tap'); animate({ from: dx, to: Math.sign(dx || speed) * w * 1.4, velocity: speed, spring: SPRINGS.swift, onUpdate: n => { el.style.translate = `${n}px 0`; el.style.opacity = String(Math.max(0, 1 - Math.abs(n) / w)) }, onComplete: gone }) }
    else animate({ from: dx, to: 0, velocity: speed, spring: SPRINGS.release, onUpdate: n => { el.style.translate = n ? `${n}px 0` : ''; el.style.rotate = n ? `${n / 40}deg` : ''; el.style.opacity = '' } })
  }
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up)
}

export function App() {
  const s = useAppState()
  const ui = useUI()
  let route = useRoute()
  useEffect(() => { const m = /^(s|d|room)-(.+)$/.exec(route); if (m) touchRecent(m[1] === 's' ? 'space' : m[1] === 'd' ? 'doc' : 'room', m[2]) }, [route])
  // "Account" is a place now: your profile, or the front door if you're signed out. Afterwards you come back here.
  useEffect(() => { if (!ui.account) return; rememberBack(route); setUI({ account: false }); go(getAuth() ? 'me' : 'signin') }, [ui.account])
  const spaceId = route.startsWith('s-') ? route.slice(2) : null
  const space = spaceId ? s.spaces.find(x => x.id === spaceId && !x.archivedAt) : undefined
  if (spaceId && !space) route = 'desk'
  const content = useRef<HTMLDivElement>(null)
  const wave = useRef(() => {
    const el = content.current
    if (!el) return
    el.classList.remove('wave'); void el.offsetWidth; el.classList.add('wave')
    setTimeout(() => el.classList.remove('wave'), 1600)
    toast('👋')
  }).current
  useGlobalKeys(wave)

  // A shareable way in: open the app at #sample to add the sample workspace.
  useEffect(() => {
    if (route !== 'sample') return
    if (!hasSample(s)) { loadSample(); toast('Sample added', undo) }
    go('desk')
  }, [route]) // eslint-disable-line

  useEffect(() => {
    const r = document.documentElement
    if (s.prefs.theme === 'system') delete r.dataset.theme
    else r.dataset.theme = s.prefs.theme
    // The browser's own bar matches.
    document.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]').forEach(m => { m.content = s.prefs.theme === 'system' ? (m.media.includes('dark') ? '#131211' : '#f8f7f4') : isDark() ? '#131211' : '#f8f7f4' })
  }, [s.prefs.theme])

  // Signing in is required: signed out, Desk opens on the front door (Door.tsx). Only pages meant for people
  // without an account get past it: a public form or question, a reset or confirm link, an invitation (which has
  // its own sign-in). A server can turn the door off (DESK_DOOR=off). The wait for its answer is the logo's entrance.
  const auth = useAuth(), ways = useWays()
  const linkIn = /^(join-|team-|form-|ask-|reset-|verify-|signed|status$)/.test(route)
  const gate = !auth && !linkIn && (ways === null || ways === false || ways.door !== false)
  const view: View = space && viewsFor(s, space.id).includes(s.prefs.views[space.id] ?? 'board') ? s.prefs.views[space.id] ?? 'board' : 'board'
  if (gate || (route === 'signin' && !auth)) return <Door gate={gate} />
  return (
    <div className={'app' + (/^(form-|ask-|status$)/.test(route) ? ' bare' : '')}>
      <main className="main">
        {space && <header className="top"><SpaceHeader id={space.id} /></header>}
        <div className="content page-in" ref={content} key={space ? `${route}:${view}` : route}>
          {space && <ExamplesBar id={space.id} />}
          {space && BARS.has(view) && viewsFor(s, space.id).includes('table') && <ViewBar spaceId={space.id} view={view} setView={v => setPref('views', { ...s.prefs.views, [space.id]: v })} canGroup={view !== 'board'} />}
          <Safe reset={`${route}:${view}`}><Suspense fallback={<Wait shape="page" label="Opening" />}>
          {space && view === 'board' && <Board spaceId={space.id} />}
          {space && view === 'list' && <ListView spaceId={space.id} />}
          {space && view === 'table' && <TableView spaceId={space.id} />}
          {space && view === 'calendar' && <CalendarView spaceId={space.id} />}
          {space && view === 'timeline' && <Timeline spaceId={space.id} />}
          {space && view === 'docs' && <Suspense fallback={null}><DocList spaceId={space.id} /></Suspense>}
          {route.startsWith('d-') && <Suspense fallback={<Wait shape="doc" label="Opening the document" />}><DocPage key={route} id={route.slice(2)} /></Suspense>}
          {space && view === 'overview' && <Overview spaceId={space.id} />}
          {space && view === 'backlog' && <Backlog spaceId={space.id} />}
          {space && view === 'insights' && <Insights spaceId={space.id} />}
          {route === 'desk' && <Desk />}
          {route === 'inbox' && <InboxPage />}
          {route === 'logbook' && <Logbook />}
          {route === 'drawer' && <Drawer />}
          {route === 'status' && <StatusPage />}
          {(route === 'me' || route.startsWith('me-')) && <ProfilePage part={route.slice(3)} />}
          {route === 'admin' && <AdminPage />}
          {route === 'listen' && <ListenPage />}
          {route.startsWith('connect-') && <ConnectPage key={route} id={route.slice(8)} />}
          {route.startsWith('form-') && <FormPage id={route.slice(5)} />}
          {route.startsWith('ask-') && <AskPage token={route.slice(4)} />}
          {route.startsWith('org-') && <OrgPage key={route} id={route.slice(4)} />}
          {route.startsWith('team-') && <TeamPage token={route.slice(5)} />}
          {/^(signed-|signin-failed)/.test(route) && <SignedPage key={route} hash={route} />}
          {route.startsWith('reset-') && <ResetPage token={route.slice(6)} />}
          {route.startsWith('verify-') && <VerifyPage token={route.slice(7)} />}
          {route.startsWith('join-') && <JoinPage token={route.slice(5)} />}
          {route.startsWith('room-') && <Suspense fallback={<Wait shape="room" label="Opening the room" />}><RoomPage key={route} id={route.slice(5)} /></Suspense>}
          </Suspense></Safe>
          <StuckNotes route={route} />
        </div>
      </main>
      {ui.card && <CardSheet key={ui.card} id={ui.card} />}
      <NextLine />
      <KnockSlips />
      {ui.cmd && <CommandMenu />}
      {ui.keys && <Shortcuts />}
      {ui.ai && <AiDialog key={ui.ai} />}
      {ui.io && <Suspense fallback={null}><ImportExport /></Suspense>}
      {ui.share && <ShareDialog id={ui.share} />}
      <Rail route={route} />
      <Suspense fallback={null}><CallBar route={route} /><FloatingPlayer /></Suspense>
      <NotesHand route={route} />
      <Dock route={route} />
      <div className="toasts" aria-live="polite" style={{ '--n': ui.toasts.length } as CSSProperties}>
        {ui.toasts.map((t, i) => (
          <div key={t.id} className={'toast' + (t.bye ? ' bye' : '') + (i < ui.toasts.length - 1 ? ' behind' : '')} style={{ '--d': ui.toasts.length - 1 - i } as CSSProperties} onPointerDown={e => tearAway(e, () => dismiss(t.id))}>
            <svg className="t-time" viewBox="0 0 20 20" aria-hidden="true">
              <circle cx="10" cy="10" r="8" />
              <circle cx="10" cy="10" r="8" className="left" style={{ animationDuration: `${t.ms}ms` }} />
            </svg>
            <span className="t-text">{t.text}</span>
            {t.undo && <button onClick={() => { t.undo!(); dismiss(t.id) }}>{t.label ?? 'Undo'}</button>}
          </div>
        ))}
      </div>
    </div>
  )
}

function Shortcuts() {
  const rows: [string, string[]][] = [
    ['Search or run a command', ['⌘', 'K']], ['New card', ['N']], ['Undo / redo', ['⌘', 'Z']], ['Go to My desk', ['G', 'D']],
    ['Go to Logbook', ['G', 'L']], ['Open a focused card', ['Enter']], ['Pick up and move a card', ['Space', '↑↓←→']], ['In a call: mute, or hold to talk', ['M']], ['Lamp on or off: light or dark', ['L']], ['Close the top layer', ['Esc']],
  ]
  return (
    <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) setUI({ keys: false }) }}>
      <div className="dialog" role="dialog" aria-label="Keyboard shortcuts">
        <h2>Keyboard shortcuts</h2>
        <div className="keys">{rows.map(([l, k]) => [<span key={l}>{l}</span>, <span key={l + 'k'} style={{ display: 'flex', gap: 4 }}>{k.map(x => <kbd key={x}>{x}</kbd>)}</span>])}</div>
      </div>
    </div>
  )
}
