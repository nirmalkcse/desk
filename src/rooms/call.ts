/*
 * The call you're in. There's one at most, and it lives outside any page: start talking in
 * a room, walk to a board, and everyone is still with you. It owns your microphone, camera
 * and shared screen, plays everyone else, and tells the room what you're sending.
 */
import { useSyncExternalStore } from 'react'
import { apiUrl } from '../lib/server'
import { liveSpaces, getState, uid } from '../lib/store'
import { syncOf } from '../lib/sync'
import { toast } from '../ui/ui'
import { feel } from '../lib/feel'
import * as amb from './ambience'
import { duckMusic } from './player'
import { DIRECT_MAX, Mesh, relayed, type Health, type Link, type Tracks } from './link'
import { closeRoom, openRoom, type Peer, type RoomSession } from './session'
import type { Me } from './me'
import { isPrivate, openId } from './ids'
import { callNow } from './callstate'

export type CallState = 'off' | 'joining' | 'on'
export interface Person extends Peer { isMe: boolean; tracks: Tracks; health: Health; talking: boolean }
type DeviceKind = 'mic' | 'cam' | 'out'
interface Saved { mic?: string; cam?: string; out?: string; clean: boolean; vol: Record<string, number> }

const KEY = 'desk:call'
const load = (): Saved => { try { return { clean: true, vol: {}, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') } } catch { return { clean: true, vol: {} } } }
const why = (e: unknown, what: string) => {
  const n = (e as DOMException)?.name
  if (!navigator.mediaDevices) return `The ${what} needs a secure (https) address.`
  if (n === 'NotAllowedError') return `The ${what} is blocked. Allow it from the address bar, then try again.`
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return `No ${what} found.`
  if (n === 'NotReadableError') return `Another app is using the ${what}.`
  return `Couldn’t turn on the ${what}.`
}

export type Surface = 'browser' | 'window' | 'monitor'
/** Chrome and Edge open their picker on the kind we ask for; Firefox and Safari show one list whatever we say. */
export const canSteer = () => !!(navigator.mediaDevices?.getSupportedConstraints?.() as { displaySurface?: boolean } | undefined)?.displaySurface
/** Only Chromium browsers can share a single tab. */
export const canShareTab = () => canSteer() && 'userAgentData' in navigator

export function shareOptions(kind: Surface): DisplayMediaStreamOptions {
  return {
    video: { displaySurface: kind, frameRate: { ideal: 24, max: 30 } },
    // Sound only from a tab. The whole computer's would send everyone's voices back to them.
    audio: kind === 'browser', systemAudio: 'exclude',
    // Asked for a tab or a window? Then the whole screen isn't even offered, so it can't be shared by mistake.
    monitorTypeSurfaces: kind === 'monitor' ? 'include' : 'exclude',
    selfBrowserSurface: 'exclude', surfaceSwitching: 'include',
  } as DisplayMediaStreamOptions
}

class Call {
  state: CallState = 'off'
  session: RoomSession | null = null
  mic = false
  cam = false
  sharing = false
  /** What we're sharing: a whole screen would show itself forever, so its preview is hidden. */
  surface = ''
  needsTap = false
  /** Talking while muted: the bar points it out, gently and rarely. */
  mutedHint = false
  talking = new Set<number>()
  devices: MediaDeviceInfo[] = []
  saved = load()
  private link: Link | null = null
  private sid = ''
  private mine: Tracks = {}
  private run = 0
  private off: (() => void)[] = []
  private audio = new Map<string, HTMLAudioElement>()
  private heard = new Map<number, number>()
  private ctx: AudioContext | null = null
  private probe: { an: AnalyserNode; src: MediaStreamAudioSourceNode; track: MediaStreamTrack; buf: Float32Array<ArrayBuffer> } | null = null
  private loud = 0
  private hintAt = 0
  private mutedAt = 0

  private subs = new Set<() => void>()
  private v = 0
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f) } }
  version = () => this.v
  private bump = () => { this.v++; callNow.state = this.state; callNow.mic = this.mic; callNow.sharing = this.sharing; this.subs.forEach(f => f()) }

  get roomId() { return this.session?.id ?? null }
  get micTrack() { return this.mine.mic ?? null }
  get cid() { return this.session?.conn.doc.clientID ?? -1 }
  static canShare = () => !!navigator.mediaDevices?.getDisplayMedia

  // ---------- in and out ----------

  async join(roomId: string, me: Me): Promise<'in' | 'door' | 'failed'> {
    if (this.state !== 'off') { if (this.roomId === roomId) return 'in'; this.leave() }
    const run = ++this.run
    const s = this.session = openRoom(roomId)
    this.state = 'joining'
    s.enter(me)
    this.off = [s.conn.subscribe(() => { this.hear(); this.bump() })]
    this.bump()
    const stop = (msg?: string) => { if (run === this.run) { this.leave(); if (msg) toast(msg) } return 'failed' as const }
    const how = await s.inside()
    if (run !== this.run) return 'failed'
    if (how === 'door') { stop(); return 'door' }
    if (how === 'alone') return stop('Can’t reach the Desk server, so there’s no one to call yet.')
    this.sid = uid()
    try {
      const r = await fetch(apiUrl('api/call'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ room: openId(roomId), direct: isPrivate(roomId) || undefined, identity: `${me.id}:${this.cid}`, name: me.name, key: s.conn.key }) })
      if (!r.ok) throw new Error(`call ${r.status}`)
      const c = await r.json() as { mode: 'livekit'; url: string; token: string } | { mode: 'direct'; iceServers: RTCIceServer[] }
      if (run !== this.run) return 'failed'
      if (c.mode === 'livekit') {
        const link = await relayed(c.url, c.token, () => { this.hear(); this.bump() }, () => stop('The call dropped. Join again when you’re ready.'))
        if (run !== this.run) { link.close(); return 'failed' }
        this.link = link
      } else {
        if (s.everyone().filter(p => p.call).length >= DIRECT_MAX) return stop(`This call is full (${DIRECT_MAX} people).`)
        this.link = new Mesh(s.conn, this.sid, c.iceServers, id => !!s.allowed.get(id), () => { this.hear(); this.bump() })
      }
    } catch (e) { console.warn(e); return stop('Couldn’t join the call. Check your connection and try again.') }
    this.state = 'on'
    s.onFocusStart = () => { if (this.mic) { void this.setMic(false); toast('Focus started, so you’re muted') } }
    const iv = setInterval(() => this.listen(), 150)
    const dev = () => void this.findDevices()
    navigator.mediaDevices?.addEventListener?.('devicechange', dev)
    this.off.push(() => clearInterval(iv), () => navigator.mediaDevices?.removeEventListener?.('devicechange', dev))
    this.tell(); dev(); feel('tap')
    return 'in'
  }

  leave() {
    this.run++
    const s = this.session
    this.off.forEach(f => f()); this.off = []
    Object.values(this.mine).forEach(t => { t.onended = null; t.stop() })
    this.mine = {}
    this.unprobe()
    this.link?.close(); this.link = null
    this.audio.forEach(a => { a.srcObject = null; a.remove() }); this.audio.clear()
    this.mic = this.cam = this.sharing = this.needsTap = this.mutedHint = false
    this.talking = new Set(); this.heard.clear(); amb.duck(false); duckMusic(false)
    this.state = 'off'; this.session = null
    if (s) {
      s.onFocusStart = null
      s.field('call', null); s.field('hand', null); s.field('point', null)
      this.announce(s.id, false)
      closeRoom(s.id)
    }
    this.bump()
  }

  /** Tell the room what we're sending, and any shared space it belongs to that a call is on. */
  private tell() {
    const s = this.session
    if (!s || this.state !== 'on') return
    s.conn.awareness.setLocalStateField('call', { sid: this.sid, mic: this.mic, cam: this.cam, screen: this.sharing })
    this.announce(s.id, true)
    this.bump()
  }
  private announce(roomId: string, on: boolean) {
    for (const sp of liveSpaces(getState())) if (sp.roomId === roomId) {
      syncOf(sp.id)?.inCall(on)
    }
  }

  // ---------- what we send ----------

  private constraints(kind: 'mic' | 'cam'): MediaStreamConstraints {
    const id = this.saved[kind], deviceId = id ? { deviceId: { ideal: id } } : {}
    return kind === 'mic'
      ? { audio: { ...deviceId, echoCancellation: true, autoGainControl: true, noiseSuppression: this.saved.clean } }
      : { video: { ...deviceId, width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 24 } } }
  }
  private async capture(kind: 'mic' | 'cam') {
    const run = this.run
    const st = await navigator.mediaDevices.getUserMedia(this.constraints(kind))
    const t = st.getTracks()[0]
    if (run !== this.run) { t.stop(); return null }
    this.mine[kind]?.stop()
    this.mine[kind] = t
    // Unplugged: carry on with whatever is left.
    t.onended = () => { if (this.mine[kind] === t) { delete this.mine[kind]; if (kind === 'mic') { const was = this.mic; this.mic = false; if (was) void this.setMic(true); else this.tell() } else void this.setCam(false) } }
    void this.findDevices() // names are only readable once permission is given
    return t
  }

  async setMic(on: boolean) {
    if (this.state !== 'on') return
    if (on && !this.mine.mic) {
      try { const t = await this.capture('mic'); if (!t) return; this.watch(t) }
      catch (e) { this.mic = false; toast(why(e, 'microphone')); this.tell(); return }
    }
    const t = this.mine.mic
    if (t) { t.enabled = on; this.link?.publish('mic', t) }
    this.mic = on && !!t; this.mutedHint = false; this.mutedAt = Date.now()
    this.tell()
  }

  async setCam(on: boolean) {
    if (this.state !== 'on') return
    if (on) {
      try { const t = await this.capture('cam'); if (!t) return; this.link?.publish('cam', t); this.cam = true }
      catch (e) { toast(why(e, 'camera')) }
    } else { const t = this.mine.cam; delete this.mine.cam; this.link?.publish('cam', null); t?.stop(); this.cam = false } // stop, so the light goes off
    this.tell()
  }

  /** Share something, or swap what you're sharing. Nothing changes until the new choice is made. */
  async share(kind: Surface) {
    if (this.state !== 'on') return
    const run = this.run
    try {
      const st = await navigator.mediaDevices.getDisplayMedia(shareOptions(kind))
      if (run !== this.run) { st.getTracks().forEach(t => t.stop()); return }
      const [v] = st.getVideoTracks(), a = st.getAudioTracks()[0] ?? null
      v.contentHint = 'detail' // keep text sharp
      v.onended = () => this.unshare() // "Stop sharing" in the browser's own bar
      // Some browsers don't say what was picked; then go by what was asked for.
      this.surface = (v.getSettings() as { displaySurface?: string }).displaySurface ?? kind
      this.drop()
      this.mine.screen = v; this.link?.publish('screen', v)
      if (a) this.mine.screenAudio = a
      this.link?.publish('screenAudio', a)
      this.sharing = true
    } catch (e) { if ((e as DOMException)?.name !== 'NotAllowedError') toast(why(e, 'screen')) } // closing the picker isn't an error
    this.tell()
  }
  unshare() {
    if (!this.sharing) return
    this.drop()
    this.link?.publish('screen', null); this.link?.publish('screenAudio', null)
    this.sharing = false; this.tell()
  }
  private drop() { for (const k of ['screen', 'screenAudio'] as const) { const t = this.mine[k]; delete this.mine[k]; if (t) { t.onended = null; t.stop() } } }

  raise(on: boolean) { this.session?.field('hand', on ? Date.now() : null); this.bump() }
  react(e: string) { this.session?.conn.awareness.setLocalStateField('react', { e, t: Date.now() }) }

  // ---------- devices ----------

  async findDevices() { try { this.devices = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.deviceId); this.bump() } catch { /* unavailable */ } }
  private keep() { try { localStorage.setItem(KEY, JSON.stringify(this.saved)) } catch { /* storage blocked */ } this.bump() }
  async use(kind: DeviceKind, id: string) {
    this.saved[kind] = id || undefined; this.keep()
    if (kind === 'out') { this.audio.forEach(a => this.route(a)); return }
    await this.again(kind)
  }
  async setClean(on: boolean) { this.saved.clean = on; this.keep(); await this.again('mic') }
  private async again(kind: 'mic' | 'cam') {
    if (!this.mine[kind]) return
    try {
      const t = await this.capture(kind)
      if (!t) return
      if (kind === 'mic') { t.enabled = this.mic; this.watch(t) }
      this.link?.publish(kind, t); this.bump()
    } catch (e) { toast(why(e, kind === 'mic' ? 'microphone' : 'camera')) }
  }
  volume = (userId: string) => this.saved.vol[userId] ?? 1
  setVolume(userId: string, v: number) { if (v === 1) delete this.saved.vol[userId]; else this.saved.vol[userId] = v; this.keep(); this.hear() }

  // ---------- what we hear ----------

  private route(a: HTMLAudioElement) { const x = a as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }; void x.setSinkId?.(this.saved.out ?? '').catch(() => {}) }

  /** Keep one player per voice, with your volume for that person. */
  private hear() {
    if (!this.link || !this.session) return
    const want = new Set<string>(), states = this.session.conn.awareness.getStates()
    for (const cid of this.link.ids()) {
      const tr = this.link.tracks(cid), user = states.get(cid)?.user as Me | undefined
      for (const k of ['mic', 'screenAudio'] as const) {
        const t = tr[k]
        if (!t) continue
        const key = `${cid}:${k}`; want.add(key)
        let a = this.audio.get(key)
        if (!a) { a = new Audio(); a.autoplay = true; this.audio.set(key, a); this.route(a) }
        if ((a.srcObject as MediaStream | null)?.getAudioTracks()[0] !== t) { a.srcObject = new MediaStream([t]); this.start(a) }
        if (user) a.volume = this.volume(user.id)
      }
    }
    for (const [k, a] of this.audio) if (!want.has(k)) { a.srcObject = null; this.audio.delete(k) }
  }
  private start(a: HTMLAudioElement) { a.play().catch(e => { if (e?.name === 'NotAllowedError') { this.needsTap = true; this.bump() } }) }
  unblock() { this.needsTap = false; this.audio.forEach(a => this.start(a)); void this.ctx?.resume(); this.bump() }

  /** Listen to our own microphone (a copy that muting doesn't silence) for the level and the "you're muted" hint. */
  private watch(t: MediaStreamTrack) {
    this.unprobe()
    try {
      this.ctx ??= new AudioContext()
      void this.ctx.resume()
      const track = t.clone(); track.enabled = true
      const src = this.ctx.createMediaStreamSource(new MediaStream([track])), an = this.ctx.createAnalyser()
      an.fftSize = 512; src.connect(an)
      this.probe = { an, src, track, buf: new Float32Array(an.fftSize) }
    } catch { /* no meter; the call still works */ }
  }
  private unprobe() { this.probe?.src.disconnect(); this.probe?.track.stop(); this.probe = null; this.loud = 0 }
  private ownLevel() {
    if (!this.probe) return 0
    const { an, buf } = this.probe
    an.getFloatTimeDomainData(buf)
    return Math.sqrt(buf.reduce((n, x) => n + x * x, 0) / buf.length) * 2.5
  }

  private listen() {
    if (!this.link) return
    const now = Date.now(), own = this.ownLevel()
    document.documentElement.style.setProperty('--mic', this.mic ? Math.min(1, own * 4).toFixed(2) : '0')
    if (this.mic && own > 0.03) this.heard.set(this.cid, now)
    for (const id of this.link.ids()) if (this.link.level(id) > 0.015) this.heard.set(id, now)
    const next = new Set([...this.heard].filter(([, t]) => now - t < 500).map(([id]) => id))
    let changed = next.size !== this.talking.size || [...next].some(x => !this.talking.has(x))
    this.talking = next
    const others = [...next].some(x => x !== this.cid)
    amb.duck(others); duckMusic(others)
    // Not right after muting: finishing your sentence to the room you're in isn't a mistake.
    this.loud = !this.mic && own > 0.06 && now - this.mutedAt > 3000 ? this.loud + 1 : 0
    if (this.loud >= 5 && now - this.hintAt > 30_000) { this.hintAt = now; this.mutedHint = changed = true }
    else if (this.mutedHint && now - this.hintAt > 4000) { this.mutedHint = false; changed = true }
    if (changed) this.bump()
  }

  // ---------- for the screen ----------

  /** Everyone in the call, you first, then in a stable order. */
  people(): Person[] {
    const s = this.session
    if (!s || !this.link) return []
    return s.everyone().filter(p => p.call && s.allowed.get(p.user.id)).map(p => {
      const isMe = p.cid === this.cid
      return { ...p, isMe, tracks: isMe ? this.mine : this.link!.tracks(p.cid), health: isMe ? 'live' as const : this.link!.health(p.cid), talking: this.talking.has(p.cid) }
    }).sort((a, b) => Number(b.isMe) - Number(a.isMe) || a.cid - b.cid)
  }
}

export const call = new Call()
export const canShare = Call.canShare
export const useCall = () => { useSyncExternalStore(call.subscribe, call.version, call.version); return call }
