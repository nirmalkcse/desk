/** Ambience we generate ourselves (no licensing): soft rain or brown noise. */
export type Sound = 'off' | 'rain' | 'brown'

let ctx: AudioContext | null = null
let src: AudioBufferSourceNode | null = null
let gain: GainNode | null = null
let level = 0.5, ducked = false

function buffer(kind: Exclude<Sound, 'off'>, c: AudioContext) {
  const len = c.sampleRate * 4
  const b = c.createBuffer(2, len, c.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch)
    let last = 0
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1
      if (kind === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.2 }
      else d[i] = w * 0.35 * (0.75 + 0.25 * Math.sin(i / 9000 + ch)) // gentle swell
    }
  }
  return b
}

const target = () => level * (ducked ? 0.35 : 1) * 0.6

export function play(kind: Sound) {
  src?.stop(); src = null
  if (kind === 'off') return
  ctx ??= new AudioContext()
  gain ??= ctx.createGain()
  const f = ctx.createBiquadFilter()
  f.type = kind === 'rain' ? 'bandpass' : 'lowpass'
  f.frequency.value = kind === 'rain' ? 1400 : 500
  f.Q.value = kind === 'rain' ? 0.6 : 0.7
  src = ctx.createBufferSource()
  src.buffer = buffer(kind, ctx)
  src.loop = true
  src.connect(f).connect(gain).connect(ctx.destination)
  gain.gain.setValueAtTime(0, ctx.currentTime)
  gain.gain.linearRampToValueAtTime(target(), ctx.currentTime + 1.2) // fade in, never start abruptly
  src.start()
}

function ramp() { if (ctx && gain) gain.gain.setTargetAtTime(target(), ctx.currentTime, 0.25) }
export function setLevel(v: number) { level = v; ramp() }
/** Lower the ambience while someone speaks. */
export function duck(on: boolean) { if (ducked !== on) { ducked = on; ramp() } }
