import type { Room, Track } from 'livekit-client'
import type { Me } from './me'
import { apiUrl } from '../lib/server'

export type VoiceState = 'off' | 'joining' | 'on' | 'error'

/** Voice and screen share through LiveKit. The SDK loads only when someone joins voice. */
export class Voice {
  state: VoiceState = 'off'
  error = ''
  mic = false
  sharing = false
  needsAudioTap = false
  speaking = new Set<string>()
  inVoice = new Set<string>()
  screen: { identity: string; track: Track } | null = null
  private room: Room | null = null
  private subs = new Set<() => void>()
  private v = 0
  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f) } }
  version = () => this.v
  private bump() { this.v++; this.subs.forEach(f => f()) }
  private fail(msg: string) { this.state = 'error'; this.error = msg; this.bump() }

  private sync() {
    const r = this.room
    this.inVoice = new Set(r ? [r.localParticipant.identity, ...r.remoteParticipants.keys()] : [])
    this.bump()
  }

  async join(roomId: string, me: Me) {
    if (this.state === 'joining' || this.state === 'on') return
    this.state = 'joining'; this.error = ''; this.bump()
    try {
      const res = await fetch(apiUrl('api/token'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ room: roomId, identity: me.id, name: me.name }) })
      if (res.status === 503) return this.fail('Voice isn’t set up on this server yet.')
      if (!res.ok) return this.fail('Couldn’t get a voice pass from the server.')
      const { url, token } = await res.json()
      const LK = await import('livekit-client')
      const room = new LK.Room({ adaptiveStream: true, dynacast: true, audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
      const E = LK.RoomEvent
      room.on(E.ActiveSpeakersChanged, sp => { this.speaking = new Set(sp.map(p => p.identity)); this.bump() })
      room.on(E.TrackSubscribed, (track, _pub, p) => {
        if (track.kind === 'audio') { const el = track.attach(); el.dataset.voice = '1'; document.body.appendChild(el) }
        if (track.source === LK.Track.Source.ScreenShare) { this.screen = { identity: p.identity, track }; this.bump() }
      })
      room.on(E.TrackUnsubscribed, track => {
        track.detach().forEach(el => el.remove())
        if (this.screen?.track === track) { this.screen = null; this.bump() }
      })
      room.on(E.LocalTrackUnpublished, pub => { if (pub.source === LK.Track.Source.ScreenShare) { this.sharing = false; if (this.screen?.identity === me.id) this.screen = null; this.bump() } })
      room.on(E.ParticipantConnected, () => this.sync())
      room.on(E.ParticipantDisconnected, () => this.sync())
      room.on(E.AudioPlaybackStatusChanged, () => { this.needsAudioTap = !room.canPlaybackAudio; this.bump() })
      room.on(E.Disconnected, () => { this.cleanup(); this.state = 'off'; this.bump() })
      await room.connect(url, token)
      this.room = room
      this.state = 'on'
      this.needsAudioTap = !room.canPlaybackAudio
      this.sync()
    } catch (e) {
      this.fail('Couldn’t connect to voice. Check your connection and try again.')
      console.warn(e)
    }
  }

  async startAudio() { await this.room?.startAudio(); this.needsAudioTap = false; this.bump() }

  async setMic(on: boolean) {
    if (!this.room) return
    try {
      await this.room.localParticipant.setMicrophoneEnabled(on)
      this.mic = on; this.bump()
    } catch {
      this.mic = false
      this.fail('Your browser blocked the microphone. Allow it in the address bar, then try again.')
      this.state = 'on'; this.bump()
    }
  }

  async share(on: boolean) {
    if (!this.room) return
    try {
      const pub = await this.room.localParticipant.setScreenShareEnabled(on, { audio: false })
      this.sharing = on
      this.screen = on && pub?.track ? { identity: this.room.localParticipant.identity, track: pub.track } : this.screen?.identity === this.room.localParticipant.identity ? null : this.screen
      this.bump()
    } catch { this.sharing = false; this.bump() }
  }

  private cleanup() {
    document.querySelectorAll('audio[data-voice]').forEach(el => el.remove())
    this.room = null; this.mic = false; this.sharing = false; this.screen = null
    this.speaking = new Set(); this.inVoice = new Set()
  }

  leave() { this.room?.disconnect(); this.cleanup(); this.state = 'off'; this.bump() }
}
