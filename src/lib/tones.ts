/*
 * Desk's own sound (docs/design-plan.md, "Knocks"), a drop of water into a porcelain bowl by default: struck objects from Desk's world, rendered by the foley
 * engine from measured vibration modes, so nothing is a sample and nothing is synthetic. A tap for something
 * addressed to you; for a call, two knocks on a wooden door, then the same tap. No two strikes are identical.
 * Rules: nothing bright above ~6 kHz, a natural decay, peaks around -18 dB so it sits under music.
 */
import { humanise, renderParts, type Part } from '../rooms/sound/foley'
import { prng } from '../rooms/sound/dsp'

export type ToneId = 'drop' | 'porcelain' | 'brass'
export type Knock = 'tap' | 'ring'
interface Tone { name: string; says: string; tap: Part[] }

export const TONES: Record<ToneId, Tone> = {
  drop: { name: 'Drop', says: 'A drop of water into a porcelain bowl', tap: [
    { kind: 'bubble', at: 0, peak: 0.55, f: 820, t60: 0.08, rise: 1.3, room: 0.3 },
    { kind: 'impact', at: 0.018, peak: 0.4, material: 'ceramic', size: 2.2, hardness: 0.12, damp: 1.3, room: 0.35 },
  ] },
  porcelain: { name: 'Porcelain', says: 'A felt mallet on a small porcelain bowl', tap: [
    { kind: 'impact', at: 0, peak: 0.9, material: 'ceramic', size: 1.8, hardness: 0.22, damp: 1.7, room: 0.32 },
    { kind: 'impact', at: 0, peak: 0.1, material: 'wood', size: 1.3, hardness: 0.3, room: 0.15 },
  ] },
  brass: { name: 'Brass', says: 'The same mallet on a brass cup, lower and warmer', tap: [
    { kind: 'impact', at: 0, peak: 0.75, material: 'metal', size: 2.5, hardness: 0.2, damp: 0.5, room: 0.3 },
    { kind: 'impact', at: 0, peak: 0.08, material: 'wood', size: 1.3, hardness: 0.3, room: 0.15 },
  ] },
}
/** Two soft knocks on a wooden door, before the tap. */
const DOOR: Part[] = [
  { kind: 'impact', at: 0, peak: 0.62, material: 'wood', size: 3.2, hardness: 0.5, damp: 0.8, room: 0.42 },
  { kind: 'impact', at: 0.17, peak: 0.52, material: 'wood', size: 3.2, hardness: 0.46, damp: 0.8, room: 0.42 },
]
export const partsFor = (id: ToneId, k: Knock): Part[] => k === 'tap' ? TONES[id].tap : [...DOOR, ...TONES[id].tap.map(p => ({ ...p, at: p.at + 0.42 }))]

/**
 * A finished stereo sound. `room` is a convolver (the browser's ConvolverNode does this live; tools do it offline):
 * it takes the mono send and returns the stereo room.
 */
export function renderKnock(id: ToneId, k: Knock, sr: number, seed: number, room?: (wet: Float32Array) => [Float32Array, Float32Array]): [Float32Array, Float32Array] {
  const r = prng(seed), d = renderParts(humanise(partsFor(id, k), r), sr, r, { lowCut: 140 })
  const [wl, wr] = room ? room(d.wet) : [d.wet, d.wet], n = d.l.length, L = new Float32Array(n), R = new Float32Array(n)
  // A gentle low-pass at ~6 kHz: nothing that pierces. Then peaks at -18 dB.
  const a = Math.exp(-2 * Math.PI * 6000 / sr); let pl = 0, pr = 0, peak = 0
  for (let i = 0; i < n; i++) {
    pl = (1 - a) * (d.l[i] + 0.35 * (wl[i] ?? 0)) + a * pl; pr = (1 - a) * (d.r[i] + 0.35 * (wr[i] ?? 0)) + a * pr
    L[i] = pl; R[i] = pr; peak = Math.max(peak, Math.abs(pl), Math.abs(pr))
  }
  const g = peak > 0 ? 10 ** (-18 / 20) / peak : 1
  for (let i = 0; i < n; i++) { L[i] *= g; R[i] *= g }
  return [L, R]
}

/** 16-bit stereo WAV, for the desktop app and for listening. */
export function wav([L, R]: [Float32Array, Float32Array], sr: number): Uint8Array {
  const n = L.length, b = new DataView(new ArrayBuffer(44 + n * 4)), s = (o: number, t: string) => [...t].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)))
  s(0, 'RIFF'); b.setUint32(4, 36 + n * 4, true); s(8, 'WAVE'); s(12, 'fmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 2, true)
  b.setUint32(24, sr, true); b.setUint32(28, sr * 4, true); b.setUint16(32, 4, true); b.setUint16(34, 16, true); s(36, 'data'); b.setUint32(40, n * 4, true)
  for (let i = 0; i < n; i++) { b.setInt16(44 + i * 4, Math.max(-1, Math.min(1, L[i])) * 32767, true); b.setInt16(46 + i * 4, Math.max(-1, Math.min(1, R[i])) * 32767, true) }
  return new Uint8Array(b.buffer)
}
