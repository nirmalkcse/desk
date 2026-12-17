/**
 * The sound department's workbench: small, exact DSP pieces used by every
 * sound in the app. Two kinds live here:
 *
 *   - pure synthesis into Float32Arrays (modal resonators, filtered noise with
 *     a state-variable filter that can be swept per sample, Minnaert bubbles,
 *     stick-slip friction, granular grit). These are how one-shot sounds are
 *     built: sample-accurate, deterministic for a given random source, and
 *     testable in Node without an audio device;
 *   - tiny Web Audio helpers (cached noise buffers, a Voice that disconnects
 *     every node it owns once its sources end, envelope writers that work on
 *     any AudioParam).
 *
 * Nothing here is sampled or fetched: everything is computed.
 */

/* ── Numbers and randomness ──────────────────────────────────────────── */

/** A random source in [0, 1). */
export type Rng = () => number;

/** A small seeded PRNG (LCG), [0, 1). The same seed is the same take. */
export function prng(seed: number): Rng {
  let x = seed >>> 0 || 1;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 4294967296;
  };
}

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
export const between = (r: Rng, a: number, b: number) => a + r() * (b - a);
/** Gaussian-ish (sum of three uniforms), mean 0, roughly unit spread. */
export const wobble = (r: Rng) => (r() + r() + r() - 1.5) * 1.15;
export const dbToGain = (db: number) => 10 ** (db / 20);

/* ── Noise ───────────────────────────────────────────────────────────── */

export type NoiseKind = "white" | "pink" | "brown";

/** `n` samples of noise, mean-free, peak around 1. Pink is Kellet's filter; brown a leaky integrator. */
export function noiseData(kind: NoiseKind, n: number, r: Rng): Float32Array {
  const d = new Float32Array(Math.max(1, n));
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
  for (let i = 0; i < d.length; i++) {
    const w = r() * 2 - 1;
    if (kind === "white") d[i] = w;
    else if (kind === "pink") {
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    } else {
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.5;
    }
  }
  let mean = 0;
  for (const v of d) mean += v;
  mean /= d.length;
  for (let i = 0; i < d.length; i++) d[i] -= mean;
  return d;
}

/** Crossfades the end of `d` into its start so it loops without a seam. In place. */
export function loopable(d: Float32Array, fade: number): Float32Array {
  const f = Math.min(Math.floor(fade), Math.floor(d.length / 3));
  for (let i = 0; i < f; i++) {
    const k = i / f;
    const a = Math.sqrt(k);
    const b = Math.sqrt(1 - k);
    d[i] = d[i] * a + d[d.length - f + i] * b;
  }
  return d.subarray(0, d.length - f) as Float32Array;
}

/* ── The state-variable filter (Zavalishin TPT): stable under fast sweeps ── */

export type FilterType = "lowpass" | "bandpass" | "highpass" | "notch";

export class SVF {
  private ic1 = 0;
  private ic2 = 0;
  private a1 = 0;
  private a2 = 0;
  private a3 = 0;
  private k = 1;
  constructor(
    private readonly sr: number,
    private readonly type: FilterType,
  ) {}
  set(fc: number, q: number): void {
    const g = Math.tan((Math.PI * clamp(fc, 10, this.sr * 0.45)) / this.sr);
    this.k = 1 / Math.max(0.05, q);
    this.a1 = 1 / (1 + g * (g + this.k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
  }
  run(x: number): number {
    const v3 = x - this.ic2;
    const v1 = this.a1 * this.ic1 + this.a2 * v3;
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1;
    this.ic2 = 2 * v2 - this.ic2;
    // Flush denormals: a long silent tail must never slow the CPU down.
    if (Math.abs(this.ic1) < 1e-20) this.ic1 = 0;
    if (Math.abs(this.ic2) < 1e-20) this.ic2 = 0;
    switch (this.type) {
      case "lowpass":
        return v2;
      case "bandpass":
        return v1 * this.k; // unity gain at the centre
      case "highpass":
        return x - this.k * v1 - v2;
      default:
        return x - this.k * v1;
    }
  }
}

/* ── Synthesis into buffers ──────────────────────────────────────────── */

/**
 * One vibration mode: a damped sinusoid starting at `start` seconds, peak
 * `amp`, falling 60 dB in `t60` s, with a linear `attack` (no click). An
 * optional `beat` (Hz) splits it into a near-degenerate pair, as round metal
 * and ceramic bodies do. Added into `d` in place. Stops at -100 dB.
 */
export function addMode(d: Float32Array, sr: number, start: number, f: number, amp: number, t60: number, attack = 0.0008, beat = 0): void {
  if (!(f > 0) || f >= sr * 0.46 || !(amp > 0)) return;
  const i0 = Math.max(0, Math.round(start * sr));
  const decay = Math.exp(-6.907755 / (Math.max(0.002, t60) * sr));
  const span = Math.min(d.length - i0, Math.ceil(Math.max(0.002, t60) * sr * (100 / 60)));
  const att = Math.max(1, Math.round(attack * sr));
  const pairs: [number, number][] = beat > 0 ? [[f, 0.55], [f + beat, 0.45]] : [[f, 1]];
  for (const [ff, share] of pairs) {
    const w = (2 * Math.PI * ff) / sr;
    const cw = Math.cos(w);
    const sw = Math.sin(w);
    let re = 0;
    let im = amp * share; // (re, im) rotates: re is a sine from zero, so the mode starts silent
    for (let i = 0; i < span; i++) {
      const a = i < att ? i / att : 1;
      d[i0 + i] += re * a;
      const nre = (re * cw - im * sw) * decay;
      im = (re * sw + im * cw) * decay;
      re = nre;
    }
  }
}

export interface NoiseShape {
  type: FilterType;
  /** Filter frequency at the start (Hz). */
  f: number;
  /** Glides here by the end (Hz), exponentially. */
  to?: number;
  q?: number;
  /** Fraction of the length spent rising (0 = a snap, 0.5 = a swell). */
  rise?: number;
  /** Curvature of the fall: 1 linear-ish, higher = faster early fall (a tap), lower = a held breath. */
  fall?: number;
  /** Roughness 0..1: random amplitude modulation, the grain of paper, cloth, sand. */
  grit?: number;
  /** Noise colour. Default white. */
  colour?: NoiseKind;
}

/** A burst of shaped noise added into `d`. */
export function addNoise(d: Float32Array, sr: number, start: number, length: number, amp: number, s: NoiseShape, r: Rng): void {
  const i0 = Math.max(0, Math.round(start * sr));
  const n = Math.min(d.length - i0, Math.max(1, Math.round(length * sr)));
  if (n <= 0 || !(amp > 0)) return;
  const f = new SVF(sr, s.type);
  const q = s.q ?? 0.8;
  const f0 = s.f;
  const f1 = s.to ?? s.f;
  const rise = clamp(s.rise ?? 0.04, 0, 0.95);
  const fall = s.fall ?? 1.6;
  const grit = clamp(s.grit ?? 0, 0, 1);
  const colour = s.colour ?? "white";
  let b = 0, p0 = 0, p1 = 0, p2 = 0;
  let am = 1;
  let amTarget = 1;
  const riseN = Math.max(1, Math.round(rise * n));
  // Normalise for the filter: narrow bands pass less energy, so a band-passed burst is lifted to
  // keep `amp` meaning roughly the same loudness whatever the band.
  const lift = s.type === "bandpass" ? Math.min(4, 0.6 + Math.sqrt(q) * 0.55) : 1;
  for (let i = 0; i < n; i++) {
    if ((i & 15) === 0) f.set(f0 * (f1 / f0) ** (i / n), q);
    let w = r() * 2 - 1;
    if (colour === "pink") {
      p0 = 0.99765 * p0 + w * 0.099046;
      p1 = 0.963 * p1 + w * 0.2965164;
      p2 = 0.57 * p2 + w * 1.0526913;
      w = (p0 + p1 + p2 + w * 0.1848) * 0.2;
    } else if (colour === "brown") {
      b = (b + 0.02 * w) / 1.02;
      w = b * 3.5;
    }
    if (grit > 0 && (i & 63) === 0) amTarget = 1 - grit + grit * 2 * r() ** 2;
    am += (amTarget - am) * 0.02;
    const env = i < riseN ? (i / riseN) ** 1.5 : (1 - (i - riseN) / (n - riseN)) ** fall;
    d[i0 + i] += f.run(w) * amp * env * am * lift;
  }
}

/**
 * A Minnaert bubble: what a water drop really sounds like. The trapped
 * bubble rings at f, its pitch rising (by `rise`, e.g. 1.6) as it shrinks
 * toward the surface, damped within `t60`.
 */
export function addBubble(d: Float32Array, sr: number, start: number, f: number, amp: number, t60: number, rise = 1.6): void {
  const i0 = Math.max(0, Math.round(start * sr));
  const n = Math.min(d.length - i0, Math.round(t60 * sr * 1.2));
  const decay = Math.exp(-6.907755 / (Math.max(0.005, t60) * sr));
  const tau = t60 * 0.5;
  let ph = 0;
  let a = amp;
  const att = Math.max(1, Math.round(0.0006 * sr));
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const ff = f * (1 + (rise - 1) * (1 - Math.exp(-t / tau)));
    if (ff >= sr * 0.45) break;
    ph += (2 * Math.PI * ff) / sr;
    d[i0 + i] += Math.sin(ph) * a * (i < att ? i / att : 1);
    a *= decay;
  }
}

/**
 * Stick-slip friction: a slide is not smooth noise but a train of tiny
 * catches and releases. `rate` catches per second (it can slow as the slide
 * loses speed), each a short resonant tick over a filtered rub.
 */
export function addFriction(d: Float32Array, sr: number, start: number, length: number, amp: number, o: { f: number; to?: number; rate: number; rateTo?: number; q?: number }, r: Rng): void {
  addNoise(d, sr, start, length, amp * 0.7, { type: "bandpass", f: o.f, to: o.to, q: o.q ?? 0.9, rise: 0.15, fall: 1.2, grit: 0.55 }, r);
  let t = 0;
  const r0 = o.rate;
  const r1 = o.rateTo ?? o.rate;
  while (t < length) {
    const k = t / length;
    const rate = r0 + (r1 - r0) * k;
    t += (0.5 + r()) / Math.max(1, rate);
    if (t >= length) break;
    const env = Math.sin(Math.PI * Math.min(1, k * 1.1)) ** 0.6;
    addNoise(d, sr, start + t, 0.0015 + r() * 0.002, amp * env * (0.35 + 0.65 * r()), { type: "bandpass", f: o.f * (1.4 + r() * 1.6), q: 2.5, rise: 0.05, fall: 2.5 }, r);
  }
}

/** Grit: sparse micro-impacts (sand, dust, a crumb under the object), `count` scattered over `length` s. */
export function addGrit(d: Float32Array, sr: number, start: number, length: number, amp: number, count: number, band: [number, number], r: Rng): void {
  for (let k = 0; k < count; k++) {
    const t = start + r() ** 1.4 * length;
    addNoise(d, sr, t, 0.0006 + r() * 0.0018, amp * (0.25 + 0.75 * r()), { type: "bandpass", f: between(r, band[0], band[1]), q: 1.8, rise: 0.02, fall: 3 }, r);
  }
}

/** Peak absolute value. */
export function peakOf(...chs: Float32Array[]): number {
  let p = 0;
  for (const d of chs) for (let i = 0; i < d.length; i++) {
    const v = Math.abs(d[i]);
    if (v > p) p = v;
  }
  return p;
}

/**
 * Finishing: a gentle DC block (one-pole high-pass near 12 Hz), a 2 ms fade
 * in and an 8 ms fade out so a buffer can never start or end on a click, and
 * NaN scrubbing. In place.
 */
export function finish(d: Float32Array, sr: number, fadeIn = 0.002, fadeOut = 0.008): Float32Array {
  const R = Math.exp((-2 * Math.PI * 12) / sr);
  let x1 = 0;
  let y1 = 0;
  const fi = Math.max(1, Math.round(fadeIn * sr));
  const fo = Math.max(1, Math.round(fadeOut * sr));
  for (let i = 0; i < d.length; i++) {
    const x = Number.isFinite(d[i]) ? d[i] : 0;
    const y = x - x1 + R * y1;
    x1 = x;
    y1 = Math.abs(y) < 1e-20 ? 0 : y;
    let g = 1;
    if (i < fi) g *= i / fi;
    const tail = d.length - 1 - i;
    if (tail < fo) g *= tail / fo;
    d[i] = y1 * g;
  }
  return d;
}

/** Samples needed to hold `seconds` plus a short tail. */
export const lengthFor = (sr: number, seconds: number) => Math.max(1, Math.ceil(sr * (seconds + 0.02)));

/* ── Web Audio helpers ───────────────────────────────────────────────── */

const caches = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();

function cache(c: BaseAudioContext): Map<string, AudioBuffer> {
  let m = caches.get(c);
  if (!m) {
    m = new Map();
    caches.set(c, m);
  }
  return m;
}

/** Copies channel data into a new AudioBuffer (works on doubles without copyToChannel). */
export function toBuffer(c: BaseAudioContext, ...chs: Float32Array[]): AudioBuffer {
  const n = Math.max(1, ...chs.map((d) => d.length));
  const b = c.createBuffer(chs.length || 1, n, c.sampleRate);
  chs.forEach((d, i) => b.getChannelData(i).set(d));
  return b;
}

/** A cached, seamless loop of noise (mono, `seconds` long), the same every session. */
export function noiseBuffer(c: BaseAudioContext, kind: NoiseKind, seconds = 4, seed = 1): AudioBuffer {
  const key = `${kind}:${seconds}:${seed}`;
  const m = cache(c);
  let b = m.get(key);
  if (!b) {
    const sr = c.sampleRate;
    const raw = noiseData(kind, Math.floor(sr * (seconds + 0.25)), prng(0x9e37 + seed * 7919 + kind.length));
    let peak = peakOf(raw) || 1;
    if (kind === "white") peak = 1;
    for (let i = 0; i < raw.length; i++) raw[i] /= peak;
    b = toBuffer(c, loopable(raw, sr * 0.25));
    m.set(key, b);
  }
  return b;
}

/** A buffer cached under `key`, made once by `make`. */
export function cachedBuffer(c: BaseAudioContext, key: string, make: () => Float32Array[]): AudioBuffer {
  const m = cache(c);
  let b = m.get(key);
  if (!b) {
    b = toBuffer(c, ...make());
    m.set(key, b);
  }
  return b;
}

/** Writes a curve onto a param as linear ramps (portable: no setValueCurveAtTime overlap rules). */
export function rampCurve(p: AudioParam, values: ArrayLike<number>, t: number, dur: number): void {
  const n = values.length;
  if (!n) return;
  p.setValueAtTime(values[0], t);
  for (let i = 1; i < n; i++) p.linearRampToValueAtTime(values[i], t + (dur * i) / (n - 1));
}

/** 0 → peak over `attack`, hold, then an exponential release to silence by `t + attack + hold + release`. */
export function swell(p: AudioParam, t: number, peak: number, attack: number, hold: number, release: number): number {
  const floor = 0.00001;
  p.setValueAtTime(floor, t);
  p.exponentialRampToValueAtTime(Math.max(floor * 2, peak), t + Math.max(0.003, attack));
  p.setValueAtTime(Math.max(floor * 2, peak), t + attack + hold);
  p.exponentialRampToValueAtTime(floor, t + attack + hold + Math.max(0.01, release));
  return t + attack + hold + release;
}

type Source = AudioScheduledSourceNode & { start(when?: number, offset?: number, duration?: number): void };

/**
 * One sounding thing and all its nodes. Every node it creates is
 * disconnected once its last source ends, so nothing leaks; `stop()`
 * silences it early.
 */
export class Voice {
  private nodes: AudioNode[] = [];
  private srcs: AudioScheduledSourceNode[] = [];
  private live = 0;
  private freed = false;
  /** Context time the last source stops. */
  end = 0;
  constructor(
    readonly c: BaseAudioContext,
    private readonly onFree?: () => void,
  ) {}
  node<T extends AudioNode>(n: T): T {
    this.nodes.push(n);
    return n;
  }
  gain(v = 1): GainNode {
    const g = this.node(this.c.createGain());
    g.gain.value = v;
    return g;
  }
  filter(type: BiquadFilterType, f: number, q = 0.707, gain = 0): BiquadFilterNode {
    const b = this.node(this.c.createBiquadFilter());
    b.type = type;
    b.frequency.value = f;
    b.Q.value = q;
    if (gain) b.gain.value = gain;
    return b;
  }
  /** A buffer source, started at `at` (with an `offset` into the buffer) and stopped at `stop`. */
  buffer(buf: AudioBuffer, at: number, stop: number, o: { offset?: number; loop?: boolean; rate?: number } = {}): AudioBufferSourceNode {
    const s = this.c.createBufferSource();
    s.buffer = buf;
    if (o.loop) s.loop = true;
    if (o.rate) s.playbackRate.value = o.rate;
    return this.source(s, at, stop, o.offset);
  }
  source<T extends AudioScheduledSourceNode>(s: T, at: number, stop: number, offset?: number): T {
    this.srcs.push(s);
    this.live++;
    s.onended = () => {
      try {
        s.disconnect();
      } catch {
        /* already gone */
      }
      if (--this.live <= 0) this.free();
    };
    if (offset !== undefined) (s as unknown as Source).start(at, offset);
    else s.start(at);
    s.stop(Math.max(at + 0.001, stop));
    this.end = Math.max(this.end, stop);
    return s;
  }
  free(): void {
    if (this.freed) return;
    this.freed = true;
    for (const n of this.nodes) {
      try {
        n.disconnect();
      } catch {
        /* already gone */
      }
    }
    this.nodes = [];
    this.onFree?.();
  }
  /** Silence now (or at `when`). */
  stop(when?: number): void {
    for (const s of this.srcs) {
      try {
        s.stop(when);
      } catch {
        /* never started or already stopped */
      }
    }
  }
}

/**
 * A slow device: few cores, little memory, or a high-latency audio path.
 * Sound then keeps fewer layers, shorter reverbs and simpler panning.
 */
export function isLiteDevice(c?: BaseAudioContext): boolean {
  try {
    const n = typeof navigator !== "undefined" ? (navigator as Navigator & { deviceMemory?: number }) : undefined;
    if (n?.hardwareConcurrency && n.hardwareConcurrency <= 2) return true;
    if (n?.deviceMemory && n.deviceMemory <= 2) return true;
    const lat = (c as AudioContext | undefined)?.baseLatency;
    if (typeof lat === "number" && lat > 0.04) return true;
  } catch {
    /* unknown: assume capable */
  }
  return false;
}
