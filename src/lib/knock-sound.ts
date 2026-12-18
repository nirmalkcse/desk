/**
 * Playing Desk's knock sounds. Rendered on this device by the foley engine (no files to load), a few variants of
 * each so no two strikes are identical, played through a small warm room. Ambient on Safari, so it mixes with
 * music and respects the silent switch. On unless turned off in your profile; the tone is chosen there too.
 */
import { renderKnock, type Knock, type ToneId } from './tones'
import { impulseData, ROOM } from '../rooms/sound/mix'

const KEY_ON = 'desk:knock-sound', KEY_TONE = 'desk:tone'
export const DEFAULT_TONE: ToneId = 'porcelain'
export const knockSoundOn = () => { try { return localStorage.getItem(KEY_ON) !== '0' } catch { return true } }
export const setKnockSound = (on: boolean) => { try { localStorage.setItem(KEY_ON, on ? '1' : '0') } catch { /* private */ } }
export const toneNow = (): ToneId => { try { const t = localStorage.getItem(KEY_TONE); return t === 'brass' || t === 'drop' || t === 'porcelain' ? t : DEFAULT_TONE } catch { return DEFAULT_TONE } }
export const setTone = (t: ToneId) => { try { localStorage.setItem(KEY_TONE, t) } catch { /* private */ } }

let ctx: AudioContext | null = null, room: ConvolverNode | null = null
const made = new Map<string, AudioBuffer[]>()
function audio() {
  if (ctx) return ctx
  try { (navigator as Navigator & { audioSession?: { type: string } }).audioSession!.type = 'ambient' } catch { /* not Safari */ }
  ctx = new AudioContext()
  const [l, r] = impulseData(ctx.sampleRate, ROOM), ir = ctx.createBuffer(2, l.length, ctx.sampleRate); ir.copyToChannel(l as Float32Array<ArrayBuffer>, 0); ir.copyToChannel(r as Float32Array<ArrayBuffer>, 1)
  room = ctx.createConvolver(); room.buffer = ir; const g = ctx.createGain(); g.gain.value = 0.22; room.connect(g).connect(ctx.destination)
  return ctx
}
/** Browsers only allow sound after someone has touched the page; this readies it on the first touch. */
export function readyKnockSound() { const go = () => { void audio().resume().catch(() => {}); removeEventListener('pointerdown', go, true); removeEventListener('keydown', go, true) }; addEventListener('pointerdown', go, true); addEventListener('keydown', go, true) }
function variant(t: ToneId, k: Knock): AudioBuffer {
  const c = audio(), key = `${t}-${k}`
  let list = made.get(key); if (!list) { list = []; made.set(key, list) }
  if (list.length < 4) { const [L, R] = renderKnock(t, k, c.sampleRate, 101 + list.length * 37), b = c.createBuffer(2, L.length, c.sampleRate); b.copyToChannel(L as Float32Array<ArrayBuffer>, 0); b.copyToChannel(R as Float32Array<ArrayBuffer>, 1); list.push(b); return b }
  return list[Math.floor(Math.random() * list.length)]
}
function strike(t: ToneId, k: Knock, db = 0) {
  const c = audio(); if (c.state !== 'running') return
  const s = c.createBufferSource(), g = c.createGain(); s.buffer = variant(t, k); g.gain.value = 10 ** (db / 20)
  s.connect(g); g.connect(c.destination); if (room) g.connect(room); s.start()
}
/** One soft tap: something addressed to you. */
export function tap(t = toneNow(), force = false) { if (force || knockSoundOn()) strike(t, 'tap') }
/** A call: knock, knock, then the tap, every 4 s, a little quieter each time, for up to 30 s or until stopped. */
export function ring(t = toneNow(), force = false): () => void {
  if (!force && !knockSoundOn()) return () => {}
  let n = 0, timer = 0
  const go = () => { strike(t, 'ring', -2 * n); n++; if (n < 8) timer = window.setTimeout(go, 4000) }
  go(); return () => clearTimeout(timer)
}
