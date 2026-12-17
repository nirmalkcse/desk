/*
 * The music player. The sound comes from the service's own player in a frame (that's what they
 * allow); the controls are Desk's. There is only ever one frame, whatever happens: starting
 * anything first clears whatever was there.
 *
 * It's kept outside React because moving a frame normally restarts it. With `moveBefore` it goes
 * from the room's panel to a small floating player and back without missing a beat, so music
 * follows you around Desk like a call does.
 */
import { useSyncExternalStore } from 'react'
import { readLink, type Track } from './links'

/** One thing in the room's queue. */
export interface Entry { id: string; url: string; name?: string }
export type Status = 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'blocked'
export interface Player {
  entry: Entry | null
  track: Track | null
  room: string
  roomName: string
  status: Status
  title: string
  /** YouTube's id for what's on now (a playlist moves through several). */
  video: string
  /** Seconds in, when that was true (performance.now), and how long it is. 0 long: live. */
  at: number
  stamp: number
  length: number
  loaded: number
  volume: number
  muted: boolean
  /** Place in a playlist. */
  place: { i: number; n: number } | null
  floating: boolean
}
const NONE: Player = { entry: null, track: null, room: '', roomName: '', status: 'idle', title: '', video: '', at: 0, stamp: 0, length: 0, loaded: 0, volume: 100, muted: false, place: null, floating: false }
let now: Player = NONE
let queue: Entry[] = []
const subs = new Set<() => void>()
const tell = () => subs.forEach(f => f())
const set = (p: Partial<Player>) => { now = { ...now, ...p }; tell() }
const listen = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const getPlayer = () => now
export const usePlayer = () => useSyncExternalStore(listen, getPlayer, getPlayer)

/** Where we are in the song at this very moment. */
export const position = (p = now, t = performance.now()) => Math.min(p.length || Infinity, p.at + (p.status === 'playing' ? (t - p.stamp) / 1000 : 0))
/** Pure: what next and previous would do. Playlists move inside themselves first. */
export function step(q: Entry[], p: Pick<Player, 'entry' | 'place'>, dir: 1 | -1): { inside: true } | { entry: Entry } | null {
  if (p.place && p.place.i + dir >= 0 && p.place.i + dir < p.place.n) return { inside: true }
  const i = q.findIndex(e => e.id === p.entry?.id), e = i < 0 ? undefined : q[i + dir]
  return e ? { entry: e } : null
}

// ---------- the one frame ----------

const YT = 'https://www.youtube-nocookie.com', SP = 'https://open.spotify.com'
let frame: HTMLIFrameElement | null = null
let corner: HTMLElement | null = null
let ducked = false, hello: ReturnType<typeof setInterval> | undefined, late: ReturnType<typeof setTimeout> | undefined
let moving: { to: number; until: number } | null = null

/** Clear out every player but this one, even one a reload of this code forgot about. */
const only = (keep: HTMLIFrameElement | null) => { if (typeof document !== 'undefined') document.querySelectorAll('iframe[data-desk-player]').forEach(f => { if (f !== keep) f.remove() }) }
const purge = () => { clearInterval(hello); clearTimeout(late); only(null); frame = null }
if (import.meta.hot) import.meta.hot.dispose(purge)

const isYT = () => !!now.track && now.track.service !== 'Spotify'
/** YouTube's player takes simple messages, so there's no need to load its script. */
const ask = (func: string, args: unknown[] = []) => { if (isYT()) frame?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), YT) }

interface YTInfo { playerState?: number; currentTime?: number; duration?: number; videoLoadedFraction?: number; volume?: number; muted?: boolean; playlist?: string[] | null; playlistIndex?: number; videoData?: { title?: string; video_id?: string } }
function heardYouTube(i: YTInfo) {
  const p: Partial<Player> = {}
  if (typeof i.currentTime === 'number') {
    // Just after a jump it may still report the old place.
    const stale = moving && performance.now() < moving.until && Math.abs(i.currentTime - moving.to) > 2
    if (!stale) { moving = null; p.at = i.currentTime; p.stamp = performance.now() }
  }
  if (typeof i.duration === 'number') p.length = i.duration
  if (typeof i.videoLoadedFraction === 'number') p.loaded = i.videoLoadedFraction
  if (typeof i.volume === 'number' && !ducked) p.volume = i.volume
  if (typeof i.muted === 'boolean') p.muted = i.muted
  if (i.videoData?.title) p.title = i.videoData.title
  if (i.videoData?.video_id) p.video = i.videoData.video_id
  if (Array.isArray(i.playlist) && i.playlist.length > 1) p.place = { i: i.playlistIndex ?? now.place?.i ?? 0, n: i.playlist.length }
  else if (typeof i.playlistIndex === 'number' && now.place) p.place = { ...now.place, i: i.playlistIndex }
  if (typeof i.playerState === 'number') {
    const s = i.playerState, to: Status | null = s === 1 ? 'playing' : s === 2 ? 'paused' : s === 3 ? (now.status === 'playing' ? 'playing' : 'loading') : s === 0 ? 'ended' : null
    if (to) {
      clearTimeout(late)
      if (to !== now.status && p.at === undefined) { p.at = position(); p.stamp = performance.now() }
      p.status = to
    }
  }
  const ended = p.status === 'ended' && now.status !== 'ended'
  if (Object.keys(p).length) set(p)
  if (ended) next(true)
}

if (typeof window !== 'undefined') addEventListener('message', e => {
  if (!frame || e.source !== frame.contentWindow) return
  if (e.origin === YT) {
    let d: { event?: string; info?: unknown }
    try { d = typeof e.data === 'string' ? JSON.parse(e.data) : e.data } catch { return }
    if (d.event === 'onError') { clearTimeout(late); set({ status: 'blocked' }) }
    else if (d.event === 'infoDelivery' || d.event === 'initialDelivery') { clearInterval(hello); heardYouTube((d.info ?? {}) as YTInfo) }
  } else if (e.origin === SP) {
    const d = e.data as { type?: string; payload?: { isPaused?: boolean; position?: number; duration?: number } } | null
    if (d?.type !== 'playback_update' || !d.payload) return
    const { isPaused, position: at = 0, duration = 0 } = d.payload, was = position()
    const over = !!isPaused && now.status === 'playing' && now.length > 5 && was > now.length - 1.5
    set({ status: isPaused ? 'paused' : 'playing', at: at / 1000, stamp: performance.now(), length: duration / 1000 })
    if (over) next(true)
  }
})

// ---------- what people do ----------

/** The room's queue, kept here so next still works once you've left the room. */
export function setQueue(room: string, q: Entry[]) {
  if (now.room && now.room !== room) return
  queue = q
  if (now.entry && !q.some(e => e.id === now.entry!.id)) stop(); else tell()
}

/** Start something. Nothing reaches YouTube or Spotify before the first time this is called. */
export function play(entry: Entry, room = now.room, roomName = now.roomName, spot: HTMLElement | null = frame?.parentElement ?? null) {
  const track = readLink(entry.url)
  if (!track?.embed || !spot) return
  const fresh = { ...NONE, room, roomName, volume: now.volume, muted: now.muted, floating: now.floating, entry, track, stamp: performance.now() }
  moving = null
  if (isYT() && frame?.isConnected && frame.parentElement === spot && track.service !== 'Spotify' && now.status !== 'blocked') {
    // Same player, next song.
    only(frame)
    const u = new URL(track.embed), list = u.searchParams.get('list'), id = u.pathname.split('/').pop()!
    set({ ...fresh, status: 'loading' })
    if (list) ask('loadPlaylist', [{ list, listType: 'playlist', index: 0 }]); else ask('loadVideoById', [{ videoId: id, startSeconds: Number(u.searchParams.get('start') ?? 0) }])
    return
  }
  purge()
  const src = new URL(track.embed), yt = track.service !== 'Spotify'
  if (yt) for (const [k, v] of Object.entries({ autoplay: '1', controls: '0', enablejsapi: '1', origin: location.origin, playsinline: '1', rel: '0', iv_load_policy: '3', disablekb: '1' })) src.searchParams.set(k, v)
  else src.searchParams.set('theme', '0')
  const f = document.createElement('iframe')
  f.dataset.deskPlayer = ''; f.title = `${track.service} player`; f.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture; clipboard-write'
  f.referrerPolicy = 'strict-origin-when-cross-origin' // YouTube refuses to play without knowing which site is asking
  f.src = src.href; frame = f
  set({ ...fresh, status: yt ? 'loading' : 'paused' })
  if (yt) {
    // Say hello until it answers, then it keeps us posted.
    f.addEventListener('load', () => { let n = 0; clearInterval(hello); hello = setInterval(() => { if (++n > 40) clearInterval(hello); f.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 'desk', channel: 'widget' }), YT) }, 250) })
    // A browser that won't start sound by itself leaves it waiting for one more press.
    late = setTimeout(() => { if (now.status === 'loading') set({ status: 'paused' }) }, 7000)
  }
  spot.append(f)
}
export function stop() { purge(); moving = null; if (now.entry) { now = { ...NONE, volume: now.volume, muted: now.muted }; tell() } }

export function toggle() {
  only(frame)
  if (!isYT()) return
  if (now.status === 'playing' || now.status === 'loading') { set({ at: position(), stamp: performance.now(), status: 'paused' }); ask('pauseVideo'); return }
  const again = now.status === 'ended'
  set({ ...(again && { at: 0 }), stamp: performance.now(), status: 'playing' })
  if (again) ask('seekTo', [0, true])
  ask('playVideo')
}
export function seek(to: number) {
  const t = Math.max(0, Math.min(now.length || 0, to))
  moving = { to: t, until: performance.now() + 1500 }
  set({ at: t, stamp: performance.now(), ...(now.status === 'ended' && { status: 'playing' as const }) }); ask('seekTo', [t, true])
}
export function next(auto = false) {
  const s = step(queue, now, 1)
  if (!s) return
  if ('entry' in s) play(s.entry)
  else if (!auto) ask('nextVideo') // a playlist moves itself along
}
/** Like any music player: early in the song goes back one, later starts it over. */
export function prev() {
  const s = step(queue, now, -1)
  if (!s || (isYT() && position() > 3)) seek(0)
  else if ('entry' in s) play(s.entry)
  else ask('previousVideo')
}
export const canNext = (p: Player) => !!step(queue, p, 1)
export function setVolume(v: number) { const n = Math.round(Math.max(0, Math.min(100, v))); set({ volume: n, muted: n === 0 }); if (n) ask('unMute'); ask('setVolume', [ducked ? Math.round(n * 0.25) : n]) }
export function mute() { const m = !now.muted; set({ muted: m }); ask(m ? 'mute' : 'unMute'); if (!m && now.volume === 0) setVolume(50) }
/** Lower the music while someone speaks. (Spotify's player has no volume to turn.) */
export function duckMusic(on: boolean) { if (ducked === on) return; ducked = on; ask('setVolume', [on ? Math.round(now.volume * 0.25) : now.volume]) }

// ---------- moving with you ----------

type Movable = { moveBefore?: (n: Node, ref: Node | null) => void }
const move = (to: HTMLElement) => {
  const t = to as Movable
  if (!frame || !frame.isConnected || typeof t.moveBefore !== 'function') return false
  try { t.moveBefore(frame, null); return true } catch { return false }
}
/** The room's panel is on screen: bring the player home. */
export function dock(spot: HTMLElement) {
  if (!frame || !now.entry) return
  if (frame.parentElement !== spot && !move(spot)) { const { entry, room, roomName } = now; purge(); play(entry, room, roomName, spot) }
  if (now.floating) set({ floating: false })
}
/** The room is going off screen: carry on in the corner if something is playing, else finish. */
export function undock() { if (!frame) return; if ((now.status === 'playing' || now.status === 'loading') && corner && move(corner)) set({ floating: true }); else stop() }
export const setCorner = (el: HTMLElement | null) => { corner = el }
