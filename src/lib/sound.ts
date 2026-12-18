/*
 * Desk's sound engine: every interface sound and knock is a real recording (tools/sound, docs/sound.md), played here.
 *
 *   - Lossless 48 kHz / 24-bit takes, loaded once and only when wanted (the interface sounds when Sound is turned on,
 *     the knocks on the first touch of the page), then kept for offline use by the service worker.
 *   - Each sound has several takes; a press never repeats the take before it, so nothing sounds machine-made.
 *   - The direct sound comes from where it happened: a press on the left of the screen is heard a little to your left,
 *     through a measured human head (SADIE II, a Neumann KU100). Its room is baked in and heard all around.
 *   - Fast repeats get softer, the way a hand does; at most a few sounds at once; a safety limiter under it all.
 *   - On Safari the audio session is "ambient": it mixes with your music and respects the silent switch.
 */

type Group = 'ui' | 'knock' | 'more' | 'timer'
interface Cue { group: Group; az: number; takes: [number, number][]; says: string }
interface Manifest { version: number; sr: number; groups: Record<Group, { dry: string; room: string; seconds: number }>; cues: Record<string, Cue>; hrir: { file: string; az: number[]; taps: number; sr: number } }
export type Spatial = 'headphones' | 'speakers'

const BASE = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/'
const url = (f: string) => `${BASE}sound/${f}`
const KEY_SPATIAL = 'desk:spatial'

let ctx: AudioContext | null = null, out: GainNode | null = null
let manifest: Promise<Manifest> | null = null
const groups = new Map<Group, Promise<{ dry: AudioBuffer; room: AudioBuffer }>>()
let heads: { az: number[]; nodes: ConvolverNode[] } | null = null, headsLoading: Promise<void> | null = null

export const spatialNow = (): Spatial => { try { return localStorage.getItem(KEY_SPATIAL) === 'speakers' ? 'speakers' : 'headphones' } catch { return 'headphones' } }
export const setSpatial = (s: Spatial) => { try { localStorage.setItem(KEY_SPATIAL, s) } catch { /* private */ } }

/** The shared context (created on demand; only a touch of the page can start it). */
export function audio(): AudioContext | null {
  if (ctx) return ctx
  try {
    try { (navigator as Navigator & { audioSession?: { type: string } }).audioSession!.type = 'ambient' } catch { /* not Safari */ }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AC) return null
    ctx = new AC({ latencyHint: 'interactive' })
    // A safety limiter at -6 dBFS (the takes peak at -20 or below; this only ever catches a pile-up), then the speakers.
    out = ctx.createGain()
    const lim = ctx.createDynamicsCompressor()
    lim.threshold.value = -6; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.001; lim.release.value = 0.12
    const back = ctx.createGain(); back.gain.value = 10 ** (-3.42 / 20) // the compressor's automatic makeup, taken back out
    out.connect(lim).connect(back).connect(ctx.destination)
    return ctx
  } catch { return null }
}

const getManifest = () => (manifest ??= fetch(url('sounds.json')).then(r => { if (!r.ok) throw new Error('sounds'); return r.json() as Promise<Manifest> }).catch(e => { manifest = null; throw e }))

async function decode(c: AudioContext, f: string): Promise<AudioBuffer> {
  const b = await (await fetch(url(f))).arrayBuffer()
  return await new Promise<AudioBuffer>((ok, no) => { const p = c.decodeAudioData(b, ok, no); if (p) p.then(ok, no) })
}

function loadGroup(g: Group): Promise<{ dry: AudioBuffer; room: AudioBuffer }> {
  let p = groups.get(g)
  if (!p) {
    p = (async () => { const c = audio()!, m = await getManifest(); const [dry, room] = await Promise.all([decode(c, m.groups[g].dry), decode(c, m.groups[g].room)]); return { dry, room } })()
    p.catch(() => groups.delete(g))
    groups.set(g, p)
  }
  return p
}

/** The measured head: one convolver per direction, built once. */
function loadHeads(): Promise<void> {
  return headsLoading ??= (async () => {
    const c = audio(); if (!c || !out) return
    const m = await getManifest(), raw = new Float32Array(await (await fetch(url(m.hrir.file))).arrayBuffer()), n = m.hrir.taps
    const nodes = m.hrir.az.map((_, i) => {
      // the pairs were measured at 48 kHz; resample by linear interpolation if this device runs at another rate
      const ratio = c.sampleRate / m.hrir.sr, len = Math.max(1, Math.round(n * ratio)), b = c.createBuffer(2, len, c.sampleRate)
      for (let ear = 0; ear < 2; ear++) {
        const src = raw.subarray((i * 2 + ear) * n, (i * 2 + ear + 1) * n), d = b.getChannelData(ear)
        for (let j = 0; j < len; j++) { const x = j / ratio, a = Math.floor(x), f = x - a; d[j] = ((src[a] ?? 0) * (1 - f) + (src[a + 1] ?? 0) * f) / ratio }
      }
      const cv = c.createConvolver(); cv.normalize = false; cv.buffer = b; cv.connect(out!); return cv
    })
    heads = { az: m.hrir.az, nodes }
  })().catch(() => { headsLoading = null })
}

/** The input of the safety limiter: where every other Desk sound (a room's ambience) joins in. */
export function output(): AudioNode | null { audio(); return out }

/** Readies a group (and the head) ahead of time, e.g. when Sound is turned on. Safe to call often. */
export function prepare(g: Group = 'ui'): void {
  const c = audio(); if (!c) return
  void loadGroup(g).catch(() => {}); if (spatialNow() === 'headphones') void loadHeads()
}

/** Resumes the context on a real touch of the page (browsers allow sound only after one). */
export function wake(): void { const c = audio(); if (c && c.state !== 'running') void c.resume().catch(() => {}) }

// ---------------------------------------------------------------- where a sound comes from
let lastPointer = { x: 0, y: 0, at: -1e9 }
if (typeof window !== 'undefined') addEventListener('pointerdown', e => { lastPointer = { x: e.clientX, y: e.clientY, at: performance.now() } }, { capture: true, passive: true })

/** Azimuth (degrees, negative = left) for a point on screen: the screen's width spans about ±22 degrees, gently. */
export function azFor(x: number, width = typeof innerWidth === 'number' ? innerWidth : 1): number {
  const u = Math.max(-1, Math.min(1, (x / Math.max(1, width)) * 2 - 1))
  return Math.round(22 * Math.sign(u) * Math.abs(u) ** 0.85 * 10) / 10
}
function here(at?: Element | { x: number; y: number } | null): number {
  if (at && 'getBoundingClientRect' in at) { const r = at.getBoundingClientRect(); return azFor(r.left + r.width / 2) }
  if (at && 'x' in at) return azFor(at.x)
  if (performance.now() - lastPointer.at < 900) return azFor(lastPointer.x)
  const f = typeof document !== 'undefined' ? document.activeElement : null
  if (f && f !== document.body) { const r = f.getBoundingClientRect(); if (r.width) return azFor(r.left + r.width / 2) }
  return 0
}

// ---------------------------------------------------------------- playing
interface Live { stop(at: number): void; end: number }
const live: Live[] = []
const lastTake = new Map<string, number>(), recent = new Map<string, number[]>()
const MAX_VOICES = 6

export interface PlayOpts {
  /** Where it happened (an element or a screen point). Default: the last press, the focused element, or ahead. */
  at?: Element | { x: number; y: number } | null
  /** Azimuth override (degrees, negative = left). */
  az?: number
  /** Level change in dB. */
  db?: number
  /** Start this many seconds from now. */
  delay?: number
  /** Pick from these takes only (indexes). */
  takes?: number[]
  /** Start this many seconds into the take (to join a long sound already under way, like the timer's last minute). */
  offset?: number
  /** Playback rate: a little higher or lower, as a tightening spring raises a ratchet's click. */
  rate?: number
  /** A long, scheduled sound: it doesn't step aside for others, and isn't softened by them. */
  keep?: boolean
}

/** Plays a sound by name. Returns a stop function. Silent (never an error) when audio isn't available yet. */
export function play(name: string, o: PlayOpts = {}): () => void {
  let stop: (() => void) | null = null, cancelled = false
  const c = audio(); if (!c) return () => {}
  void (async () => {
    try {
      const m = await getManifest(), cue = m.cues[name]; if (!cue) return
      const g = await loadGroup(cue.group); if (cancelled || c.state !== 'running') return
      if (spatialNow() === 'headphones' && !heads) await loadHeads()
      stop = start(c, name, cue, g, o)
    } catch { /* no sound is better than a broken one */ }
  })()
  return () => { cancelled = true; stop?.() }
}

function start(c: AudioContext, name: string, cue: Cue, g: { dry: AudioBuffer; room: AudioBuffer }, o: PlayOpts): () => void {
  const now = c.currentTime, t = now + 0.004 + (o.delay ?? 0)
  // a hand pressing fast presses lighter: -2 dB per press in the last 400 ms (at most -6); a double-fire within 30 ms is one sound
  const times = (recent.get(name) ?? []).filter(x => now - x < 0.4)
  if (!o.delay && !o.keep && times.length && now - times[times.length - 1] < 0.03) return () => {}
  if (!o.keep) { times.push(now); recent.set(name, times) }
  const soft = o.keep ? 0 : -Math.min(6, 2 * (times.length - 1))
  // a different take from the last one
  const pool = (o.takes ?? cue.takes.map((_, i) => i)).filter(i => i < cue.takes.length)
  let k = pool[Math.floor(Math.random() * pool.length)] ?? 0
  if (pool.length > 1 && k === lastTake.get(name)) k = pool[(pool.indexOf(k) + 1 + Math.floor(Math.random() * (pool.length - 1))) % pool.length]
  lastTake.set(name, k)
  const [at0, dur0] = cue.takes[k], off = Math.max(0, Math.min(dur0 - 0.01, o.offset ?? 0)), at = at0 + off, dur = dur0 - off
  const rate = o.rate && o.rate > 0 ? o.rate : 1
  const level = c.createGain(); level.gain.value = 10 ** (((o.db ?? 0) + soft) / 20); level.connect(out!)
  const az = o.az ?? (cue.az || here(o.at))
  const nodes: AudioNode[] = [level]
  // the direct sound, from its direction
  const dry = c.createBufferSource(); dry.buffer = g.dry
  if (spatialNow() === 'headphones' && heads) {
    const A = heads.az, x = Math.max(A[0], Math.min(A[A.length - 1], az))
    let i = 0; while (i < A.length - 2 && A[i + 1] <= x) i++
    const f = A[i + 1] === A[i] ? 0 : (x - A[i]) / (A[i + 1] - A[i])
    for (const [j, w] of [[i, Math.cos(f * Math.PI / 2)], [i + 1, Math.sin(f * Math.PI / 2)]] as [number, number][]) {
      if (w < 0.001) continue
      // the convolver feeds the limiter directly, so this voice's level is applied here, before it
      const gn = c.createGain(); gn.gain.value = w * level.gain.value; dry.connect(gn); gn.connect(heads.nodes[j]); nodes.push(gn)
    }
  } else {
    const p = c.createStereoPanner?.(); if (p) { p.pan.value = Math.max(-1, Math.min(1, Math.sin(az * Math.PI / 180) * 0.8)); dry.connect(p); p.connect(level); nodes.push(p) } else dry.connect(level)
  }
  // the room, all around
  const room = c.createBufferSource(); room.buffer = g.room; room.connect(level)
  if (rate !== 1) { dry.playbackRate.value = rate; room.playbackRate.value = rate }
  // joining midway: a 20 ms fade on every path (direct and room), never a click
  if (off > 0) for (const n of nodes) if (n instanceof GainNode) { const v = n.gain.value; n.gain.setValueAtTime(0, t); n.gain.linearRampToValueAtTime(v, t + 0.02) }
  dry.start(t, at, dur); room.start(t, at, dur)
  const end = t + dur / rate
  const v: Live = { end, stop: (when: number) => { try { level.gain.setTargetAtTime(0, when, 0.008); for (const n of nodes) if (n instanceof GainNode && n !== level) n.gain.setTargetAtTime(0, when, 0.008); dry.stop(when + 0.06); room.stop(when + 0.06) } catch { /* ended */ } } }
  if (!o.keep) live.push(v)
  room.onended = () => { const i = live.indexOf(v); if (i >= 0) live.splice(i, 1); for (const n of [dry, room, ...nodes]) try { n.disconnect() } catch { /* gone */ } }
  // never more than a few at once: the oldest steps aside
  while (live.length > MAX_VOICES) live.shift()!.stop(now)
  return () => v.stop(c.currentTime)
}

let meterNode: AnalyserNode | null = null
/** A level meter on everything Desk plays (for the listening page, and for tests: sound can be measured, not only heard). */
export function meter(): AnalyserNode | null {
  const c = audio(); if (!c || !out) return null
  if (!meterNode) { meterNode = c.createAnalyser(); meterNode.fftSize = 2048; meterNode.smoothingTimeConstant = 0; out.connect(meterNode) }
  return meterNode
}

/** The cues and what each one is (for the listening page). */
export async function cues(): Promise<Record<string, Cue>> { return (await getManifest()).cues }
