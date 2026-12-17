/*
 * How call media travels. Two ways, one shape:
 *  - Direct: browser to browser. Nothing to set up; right for small groups.
 *  - Relayed: through LiveKit when the server has it; right for bigger ones.
 * The rest of the app only sees a Link, so it never needs to know which is in use.
 */
import type { RoomConn } from './conn'
import type { InCall } from './session'

/** What each person can send, in the fixed order both browsers agree on. */
export const SLOTS = ['mic', 'cam', 'screen', 'screenAudio'] as const
export type Slot = (typeof SLOTS)[number]
export type Tracks = Partial<Record<Slot, MediaStreamTrack>>
export type Health = 'connecting' | 'live' | 'lost'
const KIND: Record<Slot, 'audio' | 'video'> = { mic: 'audio', cam: 'video', screen: 'video', screenAudio: 'audio' }

export interface Link {
  publish(slot: Slot, track: MediaStreamTrack | null): void
  tracks(cid: number): Tracks
  /** How loud someone is, 0 to 1. */
  level(cid: number): number
  health(cid: number): Health
  /** People we're connected to, even if their presence is briefly missing. */
  ids(): number[]
  close(): void
}

/** Each extra person is another upload in a direct call, so it stops here. */
export const DIRECT_MAX = 8

// ---------- direct ----------

type Signal = { sid: string; to: string } & ({ t: 'offer' | 'answer'; sdp: string } | { t: 'ice'; c: RTCIceCandidateInit } | { t: 'again' })

class Peer {
  pc: RTCPeerConnection
  got: Tracks = {}
  health: Health = 'connecting'
  /** When they dropped out of the presence list (0: they're in it). */
  missing = 0
  private early: RTCIceCandidateInit[] = []
  private watch: ReturnType<typeof setTimeout> | undefined
  private tries = 0
  private dead = false
  private queue: Promise<void> = Promise.resolve()

  constructor(public cid: number, public sid: string, private mesh: Mesh) {
    this.pc = new RTCPeerConnection({ iceServers: mesh.ice })
    this.pc.onicecandidate = e => { if (e.candidate) this.say({ t: 'ice', c: e.candidate.toJSON() }) }
    this.pc.ontrack = e => {
      const slot = SLOTS[this.pc.getTransceivers().indexOf(e.transceiver)]
      if (slot) { this.got[slot] = e.track; mesh.changed() }
    }
    this.pc.onconnectionstatechange = () => {
      const s = this.pc.connectionState
      if (s === 'connected') { this.health = 'live'; this.tries = 0; clearTimeout(this.watch); void this.tune() }
      else if (s === 'failed') this.retry(0)
      else if (s === 'disconnected') { this.health = 'connecting'; this.retry(3000) }
      mesh.changed()
    }
    // Only one side ever makes offers (the lower id), so two offers can never cross.
    if (this.leads) {
      for (const s of SLOTS) this.pc.addTransceiver(KIND[s], { direction: 'sendrecv' })
      this.run(() => this.offer())
    }
    this.retry(12_000)
  }
  private get leads() { return this.mesh.conn.doc.clientID < this.cid }
  private say(m: { t: 'offer' | 'answer'; sdp: string } | { t: 'ice'; c: RTCIceCandidateInit } | { t: 'again' }) {
    this.mesh.conn.signal(this.cid, { ...m, sid: this.mesh.sid, to: this.sid } satisfies Signal)
  }
  /** One negotiation step at a time, in order. */
  private run(f: () => Promise<void>) { this.queue = this.queue.then(() => (this.dead ? undefined : f())).catch(e => { if (!this.dead) console.warn('call', e) }) }

  private async offer(restart = false) {
    await this.fill()
    await this.pc.setLocalDescription(await this.pc.createOffer({ iceRestart: restart }))
    this.say({ t: 'offer', sdp: this.pc.localDescription!.sdp })
  }
  /** Put our current tracks in their slots. Empty slots stay open, so turning things on later needs no new handshake. */
  private async fill() {
    const ts = this.pc.getTransceivers()
    await Promise.all(SLOTS.map((s, i) => ts[i] && this.put(ts[i], this.mesh.mine[s] ?? null)))
  }
  private async put(t: RTCRtpTransceiver, track: MediaStreamTrack | null) {
    if (t.direction !== 'sendrecv') t.direction = 'sendrecv'
    if (t.sender.track !== track) await t.sender.replaceTrack(track)
  }
  publish(slot: Slot, track: MediaStreamTrack | null) {
    this.run(async () => { const t = this.pc.getTransceivers()[SLOTS.indexOf(slot)]; if (t) { await this.put(t, track); await this.tune() } })
  }
  /** Share our upload fairly: the more people, the less each copy gets. Screens keep their sharpness, not their frame rate. */
  async tune() {
    const n = Math.max(1, this.mesh.size)
    const ts = this.pc.getTransceivers()
    for (const [slot, max] of [['cam', Math.max(150_000, 900_000 / n)], ['screen', Math.max(700_000, 4_000_000 / n)]] as const) {
      const sender = ts[SLOTS.indexOf(slot)]?.sender
      if (!sender?.track) continue
      const p = sender.getParameters()
      if (!p.encodings?.length) continue
      p.encodings[0].maxBitrate = Math.round(max)
      if (slot === 'screen') p.degradationPreference = 'maintain-resolution'
      await sender.setParameters(p).catch(() => {})
    }
  }

  hear(m: Signal) {
    if (m.t === 'again') { if (this.leads) this.run(() => this.offer(true)); return }
    if (m.t === 'ice') {
      this.run(async () => { if (this.pc.remoteDescription) await this.pc.addIceCandidate(m.c).catch(() => {}); else this.early.push(m.c) })
      return
    }
    this.run(async () => {
      if (m.t === 'answer' && this.pc.signalingState !== 'have-local-offer') return // answer to an offer we already replaced
      await this.pc.setRemoteDescription({ type: m.t, sdp: m.sdp })
      for (const c of this.early.splice(0)) await this.pc.addIceCandidate(c).catch(() => {})
      if (m.t === 'offer') {
        await this.fill()
        await this.pc.setLocalDescription(await this.pc.createAnswer())
        this.say({ t: 'answer', sdp: this.pc.localDescription!.sdp })
      }
    })
  }

  private retry(ms: number) {
    clearTimeout(this.watch)
    this.watch = setTimeout(() => {
      if (this.dead || this.pc.connectionState === 'connected') return
      if (++this.tries > 4) { this.health = 'lost'; this.mesh.changed() }
      if (this.leads) this.run(() => this.offer(true)); else this.say({ t: 'again' })
      this.retry(Math.min(30_000, 5000 * this.tries))
    }, ms)
  }
  level() {
    const r = this.pc.getTransceivers()[0]?.receiver
    return r?.getSynchronizationSources?.()[0]?.audioLevel ?? 0
  }
  close() { this.dead = true; clearTimeout(this.watch); this.pc.close() }
}

export class Mesh implements Link {
  mine: Tracks = {}
  private peers = new Map<number, Peer>()
  private off: () => void
  private iv: ReturnType<typeof setInterval>
  private onlineAt = 0

  /** `member`: is this person allowed in the room? Nobody still at the door gets connected. */
  constructor(public conn: RoomConn, public sid: string, public ice: RTCIceServer[], private member: (userId: string) => boolean, public changed: () => void) {
    this.off = conn.subscribe(() => this.look())
    this.iv = setInterval(() => this.look(), 1000)
    conn.onSignal = (from, data) => {
      const m = data as Signal
      if (m?.to !== this.sid) return
      this.look()
      const p = this.peers.get(from)
      if (p && p.sid === m.sid) p.hear(m)
    }
    this.look()
  }
  get size() { return this.peers.size }

  /** Line connections up with who is in the call. */
  private look() {
    const online = this.conn.status === 'online'
    if (!online) this.onlineAt = 0; else this.onlineAt ||= Date.now()
    const states = this.conn.awareness.getStates(), before = this.peers.size
    for (const [cid, s] of states) {
      const call = s?.call as InCall | null | undefined
      if (cid === this.conn.doc.clientID || !call?.sid || !this.member(s.user?.id)) continue
      const p = this.peers.get(cid)
      if (p?.sid === call.sid) { p.missing = 0; continue }
      p?.close()
      this.peers.set(cid, new Peer(cid, call.sid, this))
    }
    for (const [cid, p] of this.peers) {
      const s = states.get(cid)
      if (s?.call?.sid && this.member(s.user?.id)) continue
      // Gone from the list. If our own connection blinked, the call itself is fine: give them time to reappear.
      p.missing ||= Date.now()
      const settled = online && Date.now() - this.onlineAt > 6000
      if (s || settled || (online && Date.now() - p.missing > 8000)) { p.close(); this.peers.delete(cid) }
    }
    if (this.peers.size !== before) { this.peers.forEach(p => void p.tune()); this.changed() }
  }

  publish(slot: Slot, track: MediaStreamTrack | null) {
    if (track) this.mine[slot] = track; else delete this.mine[slot]
    this.peers.forEach(p => p.publish(slot, track))
  }
  tracks(cid: number) { return this.peers.get(cid)?.got ?? {} }
  level(cid: number) { return this.peers.get(cid)?.level() ?? 0 }
  health(cid: number) { return this.peers.get(cid)?.health ?? 'connecting' }
  ids() { return [...this.peers.keys()] }
  close() { this.off(); clearInterval(this.iv); this.conn.onSignal = null; this.peers.forEach(p => p.close()); this.peers.clear() }
}

// ---------- relayed ----------

/** Join through LiveKit. Its SDK loads only when a call needs it. */
export async function relayed(url: string, token: string, changed: () => void, dropped: () => void): Promise<Link> {
  const LK = await import('livekit-client')
  const room = new LK.Room({ dynacast: true })
  const S = LK.Track.Source
  const SRC: Record<Slot, (typeof S)[keyof typeof S]> = { mic: S.Microphone, cam: S.Camera, screen: S.ScreenShare, screenAudio: S.ScreenShareAudio }
  const E = LK.RoomEvent
  for (const e of [E.TrackSubscribed, E.TrackUnsubscribed, E.ParticipantConnected, E.ParticipantDisconnected, E.Reconnecting, E.Reconnected] as const) room.on(e, changed)
  let closing = false
  room.on(E.Disconnected, () => { if (!closing) dropped() })
  await room.connect(url, token)
  const cidOf = (identity: string) => Number(identity.slice(identity.lastIndexOf(':') + 1))
  const who = (cid: number) => [...room.remoteParticipants.values()].find(p => cidOf(p.identity) === cid)
  const mine: Tracks = {}
  let queue: Promise<unknown> = Promise.resolve()
  return {
    publish(slot, track) {
      queue = queue.then(async () => {
        const old = mine[slot]
        if (old === (track ?? undefined)) return
        if (old) { delete mine[slot]; await room.localParticipant.unpublishTrack(old, false) }
        if (track) { mine[slot] = track; await room.localParticipant.publishTrack(track, { source: SRC[slot], name: slot }) }
      }).catch(e => console.warn('call', e))
    },
    tracks(cid) {
      const p = who(cid), out: Tracks = {}
      if (p) for (const s of SLOTS) { const t = p.getTrackPublication(SRC[s])?.track?.mediaStreamTrack; if (t) out[s] = t }
      return out
    },
    level: cid => who(cid)?.audioLevel ?? 0,
    health: cid => (who(cid) && room.state === LK.ConnectionState.Connected ? 'live' : 'connecting'),
    ids: () => [...room.remoteParticipants.values()].map(p => cidOf(p.identity)),
    close() { closing = true; void room.disconnect() },
  }
}
