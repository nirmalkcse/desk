/**
 * Natural textures, computed into buffers (pure, deterministic for a given
 * random source, unit-tested): the irregular, granular part of the world
 * that a filter on steady noise cannot fake.
 *
 *   crackle   a meteor's plasma sizzling: sparse micro-clicks and the odd
 *             pop, densest where it burns brightest;
 *   crack     the first instant of close thunder: a broadband snap, then
 *             the air tearing in a few descending bursts;
 *   nWave     a sonic boom: two pressure shocks (bow and tail), the N-shaped
 *             wave a supersonic body drags behind it;
 *   rustle    leaves in wind: clusters of tiny dry contacts whose density
 *             follows the gusts;
 *   crickets  a field cricket's chirps (pulse trains of a stridulating wing:
 *             a carrier near 4.5 kHz with its harmonic and a scrape), each
 *             cricket on its own slightly wandering tempo, resting now and
 *             then;
 *   bead      one tiny bead or grain striking a surface (spheres);
 *   gusts / rolls   control curves: wind strength on a random walk, thunder's
 *             irregular swells.
 */
import { addMode, addNoise, between, clamp, finish, peakOf, type Rng } from "./dsp";
import { MATERIALS, type Material } from "./foley";

/** Normalises `d` to peak `to`. In place. */
function normalise(d: Float32Array, to = 1): Float32Array {
  const p = peakOf(d);
  if (p > 0) for (let i = 0; i < d.length; i++) d[i] *= to / p;
  return d;
}

/** Picks an event time in [0, 1) distributed like `density` (rejection sampling). */
function sampleBy(density: (x: number) => number, r: Rng): number {
  for (let k = 0; k < 40; k++) {
    const x = r();
    if (r() <= clamp(density(x), 0, 1)) return x;
  }
  return r();
}

/** A meteor's plasma: `count` micro-clicks over `seconds`, densest around `peakAt` (0..1). Peak 1. */
export function crackleData(sr: number, seconds: number, count: number, r: Rng, o: { peakAt?: number; pops?: number; fine?: boolean } = {}): Float32Array {
  const d = new Float32Array(Math.max(1, Math.ceil(sr * (seconds + 0.05))));
  const peakAt = o.peakAt ?? 0.5;
  const density = (x: number) => Math.exp(-(((x - peakAt) / 0.32) ** 2));
  for (let k = 0; k < count; k++) {
    const t = sampleBy(density, r) * seconds;
    const big = r() < (o.pops ?? 0.15);
    const level = (0.15 + 0.85 * r() ** 2) * (big ? 1 : 0.7);
    if (big) addNoise(d, sr, t, 0.004 + r() * 0.006, level, { type: "bandpass", f: between(r, 700, 2000), q: 1.4, rise: 0.05, fall: 2.5 }, r);
    else addNoise(d, sr, t, 0.0004 + r() * (o.fine ? 0.001 : 0.0025), level, { type: "highpass", f: between(r, 2500, 9000), q: 0.8, rise: 0.02, fall: 3 }, r);
  }
  return normalise(finish(d, sr, 0.001, 0.01));
}

/** Close thunder's crack: a broadband snap and the air tearing in descending bursts. Peak 1. */
export function crackData(sr: number, r: Rng): Float32Array {
  const d = new Float32Array(Math.ceil(sr * 0.9));
  addNoise(d, sr, 0, 0.006, 1, { type: "highpass", f: 250, q: 0.6, rise: 0.02, fall: 2 }, r);
  const n = 5 + Math.floor(r() * 5);
  let t = 0.004;
  for (let k = 0; k < n; k++) {
    t += 0.008 + r() * 0.045;
    const x = k / n;
    addNoise(d, sr, t, 0.006 + r() * 0.02, (1 - 0.7 * x) * (0.5 + 0.5 * r()), { type: "bandpass", f: between(r, 4500, 1200) * (1 - 0.5 * x), q: 0.9, rise: 0.05, fall: 2, grit: 0.4 }, r);
  }
  // The rip: coarse, fast-decaying air behind the snap.
  addNoise(d, sr, 0.002, 0.5, 0.35, { type: "bandpass", f: 2400, to: 500, q: 0.6, rise: 0.02, fall: 3, grit: 0.8 }, r);
  return normalise(finish(d, sr, 0.0003, 0.02));
}

/** A sonic boom: two pressure shocks `gap` s apart, each an N-wave with finite rise. Peak 1. */
export function nWaveData(sr: number, r: Rng, gap = 0.11 + r() * 0.08): Float32Array {
  const len = 0.09 + r() * 0.04;
  const d = new Float32Array(Math.ceil(sr * (gap + len + 0.2)));
  for (const [start, amp] of [
    [0.01, 1],
    [0.01 + gap, 0.85],
  ] as const) {
    const i0 = Math.round(start * sr);
    const n = Math.round(len * sr);
    const rise = Math.max(1, Math.round(sr * 0.0012));
    for (let i = 0; i < n + rise && i0 + i < d.length; i++) {
      let v: number;
      if (i < rise) v = i / rise; // the shock: a near-instant pressure jump
      else if (i < n) v = 1 - (2 * (i - rise)) / (n - rise); // falling through ambient to under-pressure
      else v = -1 + (i - n) / rise; // the recompression back to ambient
      d[i0 + i] += v * amp;
    }
  }
  return normalise(finish(d, sr, 0.0002, 0.02));
}

/** Leaves in wind: dry contacts whose density follows `gust` (a curve 0..1 across `seconds`). Peak 1. */
export function rustleData(sr: number, seconds: number, gust: ArrayLike<number>, r: Rng, density = 60): Float32Array {
  const d = new Float32Array(Math.max(1, Math.ceil(sr * (seconds + 0.05))));
  const at = (x: number) => {
    const i = clamp(x * (gust.length - 1), 0, gust.length - 1);
    const a = Math.floor(i);
    const b = Math.min(gust.length - 1, a + 1);
    return gust[a] + (gust[b] - gust[a]) * (i - a);
  };
  let t = 0;
  // Bounded: at most density × seconds × 2 clusters.
  for (let k = 0; k < density * seconds * 2 && t < seconds; k++) {
    const g = at(t / seconds);
    t += (0.3 + r()) / Math.max(0.5, density * g ** 1.5);
    if (t >= seconds) break;
    // A cluster: a leaf flutters against others, several contacts in quick succession.
    const hits = 1 + Math.floor(r() * 4);
    let u = t;
    for (let h = 0; h < hits; h++) {
      addNoise(d, sr, u, 0.001 + r() * 0.006, (0.3 + 0.7 * r()) * (0.4 + 0.6 * g), { type: "bandpass", f: between(r, 2200, 7500), q: between(r, 0.9, 2.5), rise: 0.05, fall: 2.2, grit: 0.3 }, r);
      u += 0.003 + r() * 0.012;
    }
  }
  return normalise(finish(d, sr, 0.01, 0.05));
}

export interface CricketOptions {
  /** Song frequency (Hz), about 4.2 to 5 kHz for a field cricket. */
  f: number;
  /** Seconds between chirps. */
  period: number;
  /** Relative level. */
  level: number;
  /** Seconds before the first chirp. */
  offset?: number;
}

/** One cricket's song over `seconds`, added into `d`. */
export function addCricket(d: Float32Array, sr: number, seconds: number, o: CricketOptions, r: Rng): void {
  let t = o.offset ?? r() * o.period;
  let period = o.period;
  while (t < seconds) {
    // Now and then it rests a few beats; its tempo wanders very slightly.
    if (r() < 0.05) t += period * (2 + r() * 4);
    period = clamp(period * (1 + (r() - 0.5) * 0.02), o.period * 0.94, o.period * 1.06);
    const pulses = 3 + (r() < 0.35 ? 1 : 0);
    for (let p = 0; p < pulses; p++) {
      const s = t + p * (0.031 + r() * 0.004);
      const n = Math.round(sr * (0.014 + r() * 0.005));
      const i0 = Math.round(s * sr);
      const f = o.f * (1 + (r() - 0.5) * 0.004);
      let ph = 0;
      for (let i = 0; i < n && i0 + i < d.length; i++) {
        const x = i / n;
        const env = Math.sin(Math.PI * x) ** 2;
        ph += (2 * Math.PI * f * (1 - 0.012 * x)) / sr; // each pulse slips flat as the wing closes
        d[i0 + i] += o.level * env * (Math.sin(ph) + 0.12 * Math.sin(2 * ph));
      }
      // The scrape of the file across the plectrum: a little noise in the song's band.
      addNoise(d, sr, s, n / sr, o.level * 0.18, { type: "bandpass", f: o.f, q: 6, rise: 0.3, fall: 1 }, r);
    }
    t += period * (0.97 + r() * 0.06);
  }
}

/** A few crickets at different distances (levels) and tempos. Peak 1. */
export function cricketsData(sr: number, seconds: number, count: number, r: Rng): Float32Array {
  const d = new Float32Array(Math.max(1, Math.ceil(sr * seconds)));
  for (let k = 0; k < count; k++) addCricket(d, sr, seconds, { f: between(r, 4200, 4900), period: between(r, 0.45, 0.8), level: between(r, 0.3, 1) }, r);
  return normalise(finish(d, sr, 0.3, 0.3));
}

/** One bead or grain striking something: a tiny modal click. Peak 1. */
export function beadData(sr: number, material: Material, size: number, r: Rng): Float32Array {
  const m = MATERIALS[material];
  const t60 = m.t60 * size ** 0.6 * 0.5;
  const d = new Float32Array(Math.ceil(sr * (t60 * 1.8 + 0.01)));
  const f0 = m.base / size;
  m.modes.slice(0, 3).forEach(([ratio, lvl, mul], k) => addMode(d, sr, 0, f0 * ratio * (1 + (r() - 0.5) * 0.02), lvl * (k ? 0.6 : 1), t60 * mul, 0.0002));
  addNoise(d, sr, 0, m.contact.len * 0.7, m.contact.level * 0.8, { type: "bandpass", f: m.contact.f, q: m.contact.q, rise: 0.05, fall: 2.5 }, r);
  return normalise(finish(d, sr, 0.0001, 0.003));
}

/** Smoothed random walk, `n` points 0..1, easing in from and out to calm: the strength of wind over time. */
export function gustCurve(n: number, r: Rng, strength = 0.5): Float32Array {
  const out = new Float32Array(Math.max(2, n));
  let slow = 0.4 + r() * 0.3;
  let fast = 0;
  let vs = 0;
  for (let i = 0; i < out.length; i++) {
    vs = vs * 0.85 + (r() - 0.5) * 0.12;
    slow = clamp(slow + vs, 0.15, 1);
    fast = fast * 0.6 + (r() - 0.5) * 0.5;
    const x = i / (out.length - 1);
    const edge = Math.min(1, x / 0.18, (1 - x) / 0.22);
    const shaped = Math.max(0, edge) ** 1.4;
    out[i] = clamp((slow + fast * 0.25 * strength) * (0.55 + 0.45 * strength) * shaped, 0, 1);
  }
  out[0] = 0;
  out[out.length - 1] = 0;
  return out;
}

/** Thunder's roll: a fast rise, irregular swells as echoes arrive from the hills, a long fall. `n` points, 0..1. */
export function rollCurve(n: number, r: Rng): Float32Array {
  const out = new Float32Array(Math.max(2, n));
  const bumps = Array.from({ length: 3 + Math.floor(r() * 3) }, () => ({ at: 0.1 + r() * 0.6, w: 0.04 + r() * 0.08, h: 0.3 + r() * 0.5 }));
  for (let i = 0; i < out.length; i++) {
    const x = i / (out.length - 1);
    const rise = Math.min(1, x / 0.06);
    const body = Math.exp(-x * 2.4);
    const sw = bumps.reduce((s, b) => s + b.h * Math.exp(-(((x - b.at) / b.w) ** 2)), 0);
    out[i] = clamp(rise * (body * 0.75 + sw * body * 0.8 + 0.05 * (1 - x)), 0, 1);
  }
  out[out.length - 1] = 0;
  return out;
}
