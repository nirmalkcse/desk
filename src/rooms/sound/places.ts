/**
 * A room's ambience, generated live (nothing downloaded). Brought over from Kullvie's Ambience,
 * without its picture. Built the way a field recordist hears a place, in three planes, through a
 * proper mix (mix.ts: placement around your head, air over distance, an outdoor space, a ceiling):
 *
 *   - the bed: air, water or rain as broadband noise in several bands, never steady;
 *   - the texture: thousands of small events (drops on leaves, puddles and stone, bubbles, leaves),
 *     in varied takes laid end to end, so it never audibly loops;
 *   - the voices: a few animals at real distances, quieter, darker and wetter the further away.
 *
 * It starts only from a person's own click, fades in and out, and crossfades between places. Unlike
 * Kullvie's it keeps playing while the tab is hidden: in a study room, people work in other tabs.
 */
import { cachedBuffer, noiseBuffer, prng, rampCurve, Voice, type Rng } from "./dsp";
import { renderParts, type Part } from "./foley";
import { buildMix, place, type ImpulseSpec, type Mix, type Placement } from "./mix";
import { cricketsData, gustCurve, rollCurve, rustleData } from "./textures";

export type PlaceId = "forest" | "waterfall" | "rain" | "night" | "brown";
type SceneId = PlaceId;
/** Gain for a volume setting: perceptual (squared) and gentle at the top. */
export const volumeGain = (v: number): number => 0.42 * Math.min(1, Math.max(0, v)) ** 2;

interface Scene {
  /** Fades the whole scene (dry and its space) toward `to`, time constant `tc`. */
  fade(to: number, tc: number): void;
  /** A nearby animal answers when something is finished (see wellDone). */
  welldone(): void;
  stop(): void;
}

/** A wood in the open: sparse reflections off trunks, a medium tail, a far hillside answering. */
const OUTDOOR: ImpulseSpec = {
  seconds: 3,
  pre: 0.02,
  early: { count: 8, spread: 0.18, level: 0.22 },
  rt: [2.4, 1.6, 0.8],
  onset: 0.1,
  echoes: [
    [0.34, 0.12, 0.5],
    [0.71, 0.07, 0.75],
  ],
  seed: 0xf02e57,
};

/**
 * The scenes' level into the bus (+6 dB), measured offline through the real mix: at half volume a
 * bed sits around -34 to -38 dBFS RMS, at full volume around -22 to -26, always under the cues.
 */
const SCENE_LEVEL = 2;

let ctx: AudioContext | null = null;
let bus: Mix | null = null;
let scene: Scene | null = null;
let sceneId: SceneId | null = null;
let wanted: { scene: SceneId | null; volume: number } = { scene: null, volume: 0.5 };
/** Someone is talking: the place steps back. */
let ducked = false;
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(Math.random() * xs.length)];
const rnd: Rng = () => Math.random();

function context(): AudioContext | null {
  if (ctx) return ctx;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  ctx = new AC({ latencyHint: "playback" });
  bus = buildMix(ctx, { spaces: ["sky"], skySpec: OUTDOOR, roomTone: false, volume: 0, returns: { sky: 0.7 } });
  return ctx;
}

/* ── Building blocks ── */

/** Where a voice is: pan (-1..1) and distance (0 near .. 1 far) as a real position outdoors. */
const at = (pan: number, distance: number, el = 0): Placement => ({ az: Math.max(-1, Math.min(1, pan)) * 80, el, dist: 1.5 + distance * 26, outdoor: true });

/**
 * Moves parameters together on a slow random walk between `lo` and `hi`: a
 * new target every few seconds, approached gently. The difference between a
 * recording and a loop.
 */
function wander(c: AudioContext, params: AudioParam[], lo: number, hi: number, every: [number, number], glide: number): () => void {
  let live = true;
  let timer = 0;
  let v = rand(lo, hi);
  for (const p of params) p.setValueAtTime(v, c.currentTime);
  const step = () => {
    if (!live) return;
    // A walk, not a jump: mostly near where it is, now and then a bigger move (a gust).
    const span = (hi - lo) * (Math.random() < 0.2 ? 0.9 : 0.35);
    v = Math.max(lo, Math.min(hi, v + (Math.random() * 2 - 1) * span));
    for (const p of params) p.setTargetAtTime(v, c.currentTime, glide);
    timer = window.setTimeout(step, rand(every[0], every[1]) * 1000);
  };
  step();
  return () => {
    live = false;
    window.clearTimeout(timer);
  };
}

/**
 * A wide noise bed: two decorrelated sources either side (so it surrounds
 * you instead of sitting in the middle), each through a filter; level and
 * colour wander, both sides together.
 */
function bed(sv: Voice, m: Mix, kind: "pink" | "brown" | "white", type: BiquadFilterType, freq: [number, number], q: number, level: [number, number], every: [number, number] = [3, 8], glide = 1.6, width = 55): () => void {
  const c = sv.c as AudioContext;
  const freqs: AudioParam[] = [];
  const gains: AudioParam[] = [];
  for (const side of [-1, 1]) {
    const src = sv.buffer(noiseBuffer(c, kind, 6, side > 0 ? 11 : 12), c.currentTime, c.currentTime + 36000, { loop: true, offset: Math.random() * 5, rate: rand(0.97, 1.03) });
    const f = sv.filter(type, freq[0], q);
    const g = sv.gain(0);
    src.connect(f).connect(g).connect(place(m, sv, { az: side * width, el: 5, dist: 4, outdoor: true, sky: 0.25 }));
    freqs.push(f.frequency);
    gains.push(g.gain);
  }
  const a = wander(c, freqs, freq[0], freq[1], every, glide * 1.3);
  const b = wander(c, gains, level[0], level[1], every, glide);
  return () => {
    a();
    b();
  };
}

/** Calls `fn` again and again after random gaps (seconds), until stopped. */
function every(min: number, max: number, fn: () => void, first?: number): () => void {
  let timer = 0;
  let live = true;
  const next = (gap: number) => {
    timer = window.setTimeout(() => {
      if (!live) return;
      fn();
      next(min + Math.random() * (max - min));
    }, gap * 1000);
  };
  next(first ?? min + Math.random() * (max - min));
  return () => {
    live = false;
    window.clearTimeout(timer);
  };
}

/**
 * A texture stream: takes from a bank laid end to end on the audio clock with
 * crossfades, each in a new place and at a slightly different speed, so the
 * texture is continuous and never audibly loops. Takes render lazily, the
 * first time each is needed.
 */
function textureStream(m: Mix, bank: (k: number) => AudioBuffer, size: number, o: { level: () => number; spread: number; dist: [number, number]; el?: [number, number]; overlap?: number }): () => void {
  const c = m.c as AudioContext;
  let live = true;
  let horizon = c.currentTime + 0.1;
  let timer = 0;
  const fade = o.overlap ?? 0.6;
  const loop = () => {
    if (!live) return;
    {
      if (horizon < c.currentTime) horizon = c.currentTime + 0.05;
      // Well ahead: a hidden tab's timers run only about once a second.
      while (horizon < c.currentTime + 3) {
        const buf = bank(Math.floor(Math.random() * size));
        const rate = rand(0.94, 1.06);
        const len = buf.duration / rate;
        const v = new Voice(c);
        const node = place(m, v, { az: rand(-o.spread, o.spread), el: rand(...(o.el ?? [0, 20])), dist: rand(...o.dist), outdoor: true });
        const src = v.buffer(buf, horizon, horizon + len, { rate });
        const g = v.gain(0);
        const lvl = Math.max(0.0001, o.level());
        g.gain.setValueAtTime(0, horizon);
        g.gain.linearRampToValueAtTime(lvl, horizon + fade);
        g.gain.setValueAtTime(lvl, horizon + len - fade);
        g.gain.linearRampToValueAtTime(0, horizon + len);
        src.connect(g).connect(node);
        horizon += len - fade;
      }
    }
    timer = window.setTimeout(loop, 400);
  };
  loop();
  return () => {
    live = false;
    window.clearTimeout(timer);
  };
}

/**
 * Runs each task in its own idle moment (a long render never lands in the middle of a frame or a
 * sound), in order, until done or stopped. Returns the stop.
 */
function idleEach(tasks: (() => unknown)[]): () => void {
  let live = true;
  let i = 0;
  let handle = 0;
  const ric = typeof window.requestIdleCallback === "function";
  const next = () => {
    if (!live || i >= tasks.length) return;
    const run = (d?: IdleDeadline) => {
      if (!live) return;
      // Several small takes may fit one idle moment; a big one gets a moment to itself.
      do tasks[i++]();
      while (live && i < tasks.length && d && d.timeRemaining() > 12);
      next();
    };
    handle = ric ? window.requestIdleCallback(run, { timeout: 2000 }) : window.setTimeout(run, 60);
  };
  next();
  return () => {
    live = false;
    if (ric) window.cancelIdleCallback(handle);
    else window.clearTimeout(handle);
  };
}

/** A smooth curve (Float32Array) sampled from f(x), x in 0..1. */
const curve = (n: number, f: (x: number) => number) => Float32Array.from({ length: n }, (_, i) => f(i / (n - 1)));

/* ── Voices: birds and night creatures ── */

/** A creature somewhere in the scene: its own voice (freed when it falls silent) and position. */
function creature(m: Mix, p: Placement): { v: Voice; node: AudioNode } {
  const v = new Voice(m.c);
  return { v, node: place(m, v, p) };
}

/** One bird syllable: a whistle along a pitch contour with a soft swell, a faint harmonic and a little flutter. */
function syllable(v: Voice, to: AudioNode, t: number, dur: number, f0: number, contour: (x: number) => number, level: number, harm = 0.1): void {
  const amp = curve(24, (x) => level * Math.pow(Math.sin(Math.PI * Math.min(1, x * 1.04)), 0.7));
  amp[0] = 0;
  amp[amp.length - 1] = 0;
  const g = v.gain(0);
  rampCurve(g.gain, amp, t, dur);
  g.connect(to);
  for (const [mul, lvl] of [[1, 1], [2, harm]] as const) {
    if (lvl <= 0) continue;
    const o = v.source(v.c.createOscillator(), t, t + dur + 0.02);
    rampCurve(o.frequency, curve(24, (x) => f0 * mul * contour(x) * (1 + 0.004 * Math.sin(x * 40))), t, dur);
    const k = v.gain(lvl);
    o.connect(k).connect(g);
  }
}

type Contour = (x: number) => number;
const RISE: Contour = (x) => 1 + 0.28 * x;
const FALL: Contour = (x) => 1.22 - 0.3 * x;
const ARCH: Contour = (x) => 1 + 0.18 * Math.sin(Math.PI * x);
const SWOOP: Contour = (x) => 1 + 0.35 * x * x - 0.1 * x;
const CHIP: Contour = (x) => 1.3 - 0.45 * x;
const QUAVER: Contour = (x) => 1 + 0.02 * Math.sin(2 * Math.PI * 7 * x) - 0.05 * x;

function breath(v: Voice, to: AudioNode, t: number, dur: number, f: number, level: number): void {
  const src = v.buffer(noiseBuffer(v.c, "white", 2, 13), t, t + dur + 0.02, { offset: Math.random() * 1.5 });
  const bp = v.filter("bandpass", f * 1.5, 3);
  const g = v.gain(0);
  rampCurve(g.gain, curve(16, (x) => level * Math.sin(Math.PI * x)), t, dur);
  src.connect(bp).connect(g).connect(to);
}

/** A thrush: a short motif, sung two or three times over, then a new one next time. */
function thrush(m: Mix, near = false): void {
  const { v, node } = creature(m, at(rand(-0.8, 0.8), near ? rand(0, 0.15) : rand(0.25, 0.75), rand(5, 30)));
  const base = rand(2100, 3400);
  const motif = Array.from({ length: 2 + Math.floor(Math.random() * 2) }, () => ({ c: pick([RISE, FALL, ARCH, SWOOP]), f: base * rand(0.85, 1.25), d: rand(0.07, 0.16) }));
  const reps = 2 + Math.floor(Math.random() * 2);
  let t = m.c.currentTime + 0.05;
  const lvl = near ? 0.06 : 0.05;
  for (let r = 0; r < reps; r++) {
    for (const n of motif) {
      syllable(v, node, t, n.d, n.f, n.c, lvl * rand(0.8, 1));
      t += n.d + rand(0.04, 0.08);
    }
    t += rand(0.18, 0.32);
  }
}

/** A warbler's trill: quick falling chirps, the whole run drifting down and fading. */
function warbler(m: Mix): void {
  const { v, node } = creature(m, at(rand(-0.9, 0.9), rand(0.35, 0.8), rand(10, 35)));
  const n = 10 + Math.floor(Math.random() * 9);
  const base = rand(4200, 5600);
  let t = m.c.currentTime + 0.05;
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1);
    const d = rand(0.032, 0.045);
    syllable(v, node, t, d, base * (1 - 0.18 * x), CHIP, 0.04 * Math.sin(Math.PI * (0.15 + 0.85 * x)) + 0.008, 0.05);
    t += d + rand(0.014, 0.024);
  }
}

/** A dove far across the clearing: low, soft hoots, more breath than tone. */
function dove(m: Mix): void {
  const { v, node } = creature(m, at(rand(-0.7, 0.7), rand(0.7, 0.9), 10));
  const f = rand(470, 560);
  const pattern = [0.32, 0.5, 0.26, 0.26, 0.42];
  let t = m.c.currentTime + 0.05;
  pattern.forEach((d, i) => {
    syllable(v, node, t, d, f * (i === 1 ? 1.06 : 1), ARCH, 0.12, 0.25);
    breath(v, node, t, d, f, 0.03);
    t += d + (i === 1 ? 0.35 : 0.12);
  });
}

/** A tawny owl across the valley: "hoo ... hu, hoo-oo-oo-ooo", breathy and far. */
function owl(m: Mix): void {
  const { v, node } = creature(m, at(rand(-0.8, 0.8), rand(0.65, 0.85), 15));
  const f = rand(380, 440);
  const t = m.c.currentTime + 0.05;
  syllable(v, node, t, 0.42, f, FALL, 0.13, 0.2);
  syllable(v, node, t + 1.6, 0.14, f * 1.02, ARCH, 0.09, 0.2);
  syllable(v, node, t + 1.95, 0.95, f, QUAVER, 0.12, 0.22);
  breath(v, node, t, 0.42, f, 0.05);
  breath(v, node, t + 1.95, 0.95, f, 0.04);
}

/** A nightingale's crescendo: the same pure note, louder each time, then a burst of trill. */
function nightingale(m: Mix): void {
  const { v, node } = creature(m, at(rand(-0.5, 0.5), 0.15, 10));
  const f = rand(2600, 3100);
  let t = m.c.currentTime + 0.05;
  for (let i = 0; i < 6; i++) {
    syllable(v, node, t, 0.11, f, ARCH, 0.02 + i * 0.009, 0.06);
    t += 0.2;
  }
  for (let i = 0; i < 9; i++) {
    syllable(v, node, t, 0.035, f * 1.35, CHIP, 0.05, 0.04);
    t += 0.055;
  }
}

/** A katydid far off: two or three dry rasps ("ka-ty-did"), each a train of tooth strikes. */
function katydid(m: Mix): void {
  const { v, node } = creature(m, at(rand(-0.9, 0.9), rand(0.5, 0.85), 5));
  let t = m.c.currentTime + 0.05;
  const n = 2 + Math.floor(Math.random() * 2);
  for (let i = 0; i < n; i++) {
    const d = rand(0.06, 0.1);
    const src = v.buffer(noiseBuffer(v.c, "white", 2, 14), t, t + d + 0.01, { offset: Math.random() });
    const bp = v.filter("bandpass", rand(6500, 8500), 4);
    const g = v.gain(0);
    const teeth = Math.max(8, Math.round(d * 300));
    rampCurve(g.gain, curve(teeth, (x) => (Math.round(x * teeth) % 2 ? 0.03 : 0.14) * Math.sin(Math.PI * x)), t, d);
    src.connect(bp).connect(g).connect(node);
    t += d + rand(0.09, 0.14);
  }
}

/** Tree crickets far off: a soft, continuous pulsing trill, rising and falling as a chorus. */
function treeCrickets(sv: Voice, m: Mix): () => void {
  const c = sv.c as AudioContext;
  const node = place(m, sv, at(0, 0.85, -5));
  const now = c.currentTime;
  const o = sv.source(c.createOscillator(), now, now + 36000);
  o.frequency.value = rand(2900, 3200);
  const am = sv.gain(0.5);
  const lfo = sv.source(c.createOscillator(), now, now + 36000);
  lfo.frequency.value = rand(34, 42);
  const depth = sv.gain(0.5);
  lfo.connect(depth).connect(am.gain);
  const level = sv.gain(0);
  o.connect(am).connect(level).connect(node);
  return wander(c, [level.gain], 0.003, 0.011, [4, 10], 2.5);
}

/* ── Banks of rendered takes (pure given their seed) ── */

function normaliseTo(chs: Float32Array[], to: number): Float32Array[] {
  let p = 0;
  for (const d of chs) for (const v of d) p = Math.max(p, Math.abs(v));
  if (p > 0) for (const d of chs) for (let i = 0; i < d.length; i++) d[i] *= to / p;
  return chs;
}

/** Rain on a forest floor, 3 s: drops on leaves, into puddles, on stone and on wood, `rate` per second. */
export function rainTake(sr: number, rate: number, seed: number): Float32Array[] {
  const r = prng(seed);
  const parts: Part[] = [];
  for (let t = r() * 0.05; t < 2.95 && parts.length < 600; t += -Math.log(1 - r()) / rate) {
    const pan = r() * 2 - 1;
    const room = 0.2 + r() * 0.3;
    const surface = r();
    if (surface < 0.55) parts.push({ kind: "noise", length: 0.004 + r() * 0.018, peak: 0.25 + r() * 0.75, shape: { type: "bandpass", f: 1400 + r() * 4800, q: 1.5 + r() * 2.5, rise: 0.04, fall: 2.4 }, at: t, pan, room });
    else if (surface < 0.75) {
      parts.push({ kind: "bubble", f: 900 + r() * 1700, peak: 0.25 + r() * 0.5, t60: 0.03 + r() * 0.04, rise: 1.5 + r() * 0.5, at: t, pan, room });
      parts.push({ kind: "noise", length: 0.003, peak: 0.2, shape: { type: "highpass", f: 3000, q: 0.7, rise: 0.05, fall: 2.5 }, at: t, pan, room });
    } else if (surface < 0.9) parts.push({ kind: "impact", material: "stone", size: 0.4 + r() * 0.5, peak: 0.2 + r() * 0.4, hardness: 0.5 + r() * 0.3, at: t, pan, room });
    else parts.push({ kind: "impact", material: "wood", size: 0.6 + r() * 0.6, peak: 0.2 + r() * 0.4, hardness: 0.3 + r() * 0.3, at: t, pan, room });
  }
  const rd = renderParts(parts, sr, r, { lowCut: 200 });
  return normaliseTo([rd.l, rd.r], 0.9);
}

/** Falling water's babble, 3 s: many small bubbles at random sizes. */
export function babbleTake(sr: number, seed: number): Float32Array[] {
  const r = prng(seed);
  const parts: Part[] = [];
  for (let t = 0; t < 2.95; t += -Math.log(1 - r()) / 45) parts.push({ kind: "bubble", f: 300 + r() ** 1.5 * 2400, peak: 0.2 + r() * 0.8, t60: 0.02 + r() * 0.06, rise: 1.3 + r() * 0.6, at: t, pan: r() * 2 - 1, room: 0.3 });
  const rd = renderParts(parts, sr, r, { lowCut: 180 });
  return normaliseTo([rd.l, rd.r], 0.9);
}

/** The eave takes (4), rendered once and kept. */
function eaveTake(c: BaseAudioContext, k: number): AudioBuffer {
  return cachedBuffer(c, `eave:${k}`, () => {
    const r = prng(0xea7e + k * 31);
    const rd = renderParts(
      [
        { kind: "bubble", f: 520 + r() * 380, peak: 1, t60: 0.08 + r() * 0.05, rise: 1.6, at: 0, room: 0.4 },
        { kind: "noise", length: 0.02, peak: 0.35, shape: { type: "bandpass", f: 2200, q: 0.8, rise: 0.05, fall: 2 }, at: 0, room: 0.3 },
        { kind: "bubble", f: 1700 + r() * 600, peak: 0.25, t60: 0.03, at: 0.09 + r() * 0.05, room: 0.4 },
      ],
      c.sampleRate,
      r,
      { lowCut: 200 },
    );
    return normaliseTo([rd.l], 0.9);
  });
}

/** A heavy drip from an eave or a big leaf: a fat drop into a puddle with a splash. */
function eaveDrip(m: Mix, p: Placement): void {
  const c = m.c;
  const k = Math.floor(Math.random() * 4);
  const buf = eaveTake(m.c, k);
  const { v, node } = creature(m, p);
  const t = c.currentTime + 0.02;
  const src = v.buffer(buf, t, t + buf.duration + 0.05, { rate: rand(0.95, 1.05) });
  const g = v.gain(rand(0.04, 0.07));
  src.connect(g).connect(node);
}

/** Thunder far beyond the canopy: a long, soft roll with a coarse edge, never a crack. */
function farThunder(m: Mix): void {
  const { v, node } = creature(m, at(rand(-0.6, 0.6), 0.85, 15));
  const t = m.c.currentTime + 0.05;
  const len = rand(4, 6.5);
  const roll = rollCurve(48, rnd);
  for (const [kind, f, lvl] of [
    ["brown", 160, 0.45],
    ["pink", 420, 0.04],
  ] as const) {
    const src = v.buffer(noiseBuffer(v.c, kind, 6, 15), t, t + len + 0.1, { loop: true, offset: Math.random() * 4, rate: rand(0.45, 0.6) });
    const lp = v.filter(kind === "brown" ? "lowpass" : "bandpass", f, 0.7);
    const g = v.gain(0);
    rampCurve(g.gain, Array.from(roll, (x) => x * lvl), t, len);
    src.connect(lp).connect(g).connect(node);
  }
}

/* ── The near field: small things close by, now and then ── */

/**
 * Something small flying past the listener's head, left to right or back: a bee's buzz (its wingbeat,
 * around 230 Hz, with a ragged harmonic series) or a moth's soft flutter. It swells as it nears, its
 * pitch drops as it passes (Doppler), and it is heard turning through the space binaurally.
 */
function flyBy(m: Mix, kind: "bee" | "moth"): void {
  const c = m.c;
  const fromLeft = Math.random() < 0.5;
  const dur = kind === "bee" ? rand(1.6, 2.6) : rand(1.1, 1.8);
  const t = c.currentTime + 0.05;
  const v = new Voice(c);
  const node = place(m, v, { az: fromLeft ? -85 : 85, el: rand(-5, 25), dist: 1.4, outdoor: true, to: { az: fromLeft ? 85 : -85, el: rand(0, 30), dist: 1.6 }, at: t, dur });
  const env = v.gain(0);
  // Loudest as it passes closest, a moment after the middle (it was coming toward you).
  rampCurve(env.gain, curve(32, (x) => Math.pow(Math.sin(Math.PI * Math.min(1, x * 1.05)), 2.2)), t, dur);
  env.connect(node);
  if (kind === "bee") {
    const f = rand(205, 245);
    const doppler = curve(24, (x) => f * (1.035 - 0.07 * (1 / (1 + Math.exp(-(x - 0.5) * 9)))) * (1 + 0.012 * Math.sin(x * 37)));
    for (const [mul, lvl, type] of [
      [1, 0.035, "sawtooth"],
      [2.01, 0.015, "triangle"],
    ] as const) {
      const o = v.source(c.createOscillator(), t, t + dur + 0.05);
      o.type = type;
      rampCurve(o.frequency, Array.from(doppler, (x) => x * mul), t, dur);
      const lp = v.filter("lowpass", 2200, 0.7);
      const k = v.gain(lvl);
      o.connect(lp).connect(k).connect(env);
    }
  } else {
    // A moth: soft air pushed by big slow wings, about 30 beats a second, no tone at all.
    const src = v.buffer(noiseBuffer(c, "pink", 2, 21), t, t + dur + 0.05, { offset: Math.random() });
    const bp = v.filter("bandpass", rand(500, 800), 0.9);
    const am = v.gain(0.4);
    const lfo = v.source(c.createOscillator(), t, t + dur + 0.05);
    lfo.frequency.value = rand(24, 34);
    const depth = v.gain(0.4);
    lfo.connect(depth).connect(am.gain);
    const k = v.gain(0.16);
    src.connect(bp).connect(am).connect(k).connect(env);
  }
}

/** The drum takes (3), rendered once and kept. */
function drumTake(c: BaseAudioContext, k: number): AudioBuffer {
  return cachedBuffer(c, `drum:${k}`, () => {
    const r = prng(0xd2a + k * 41);
    const rd = renderParts([{ kind: "rattle", material: "wood", size: 0.9 + r() * 0.3, hardness: 0.7, count: 14 + Math.floor(r() * 8), gap: 0.045 + r() * 0.01, ratio: 0.995, fade: 0.93, detune: 0.03, at: 0, peak: 1 }], c.sampleRate, r, { lowCut: 300 });
    return normaliseTo([rd.l], 0.9);
  });
}

/** A great spotted woodpecker drumming on a dead branch across the wood: a fast, fading roll. */
function woodpecker(m: Mix): void {
  const k = Math.floor(Math.random() * 3);
  const buf = drumTake(m.c, k);
  const { v, node } = creature(m, at(rand(-0.9, 0.9), rand(0.55, 0.8), rand(15, 30)));
  const t = m.c.currentTime + 0.05;
  const src = v.buffer(buf, t, t + buf.duration + 0.05, { rate: rand(0.96, 1.04) });
  src.connect(v.gain(0.07)).connect(node);
}

/** The twig takes (4), rendered once and kept. */
function twigTake(c: BaseAudioContext, k: number): AudioBuffer {
  return cachedBuffer(c, `twig:${k}`, () => {
    const r = prng(0x7e1 + k * 13);
    const parts: Part[] = [];
    let t = 0;
    for (let i = 0; i < 3 + Math.floor(r() * 3); i++) {
      parts.push({ kind: "impact", material: "wood", size: 0.25 + r() * 0.2, hardness: 0.6, peak: 0.4 + r() * 0.4, at: t, pan: r() * 0.4 - 0.2 });
      parts.push({ kind: "noise", length: 0.03 + r() * 0.05, peak: 0.25, shape: { type: "bandpass", f: 2500 + r() * 2500, q: 1.2, rise: 0.1, fall: 2 }, at: t + 0.005 });
      t += 0.08 + r() * 0.16;
    }
    parts.push({ kind: "noise", length: 0.06, peak: 0.35, shape: { type: "bandpass", f: 900, q: 0.8, rise: 0.05, fall: 2 }, at: t + 0.1 });
    const rd = renderParts(parts, c.sampleRate, r, { lowCut: 250 });
    return normaliseTo([rd.l], 0.9);
  });
}

/** A beech nut or a twig dropping through the canopy nearby: a tick, a skitter through leaves, a soft landing. */
function twigFall(m: Mix): void {
  const k = Math.floor(Math.random() * 4);
  const buf = twigTake(m.c, k);
  const { v, node } = creature(m, { ...at(rand(-0.7, 0.7), rand(0.05, 0.2), 0), el: rand(10, 50) });
  const t = m.c.currentTime + 0.05;
  v.buffer(buf, t, t + buf.duration + 0.05).connect(v.gain(0.05)).connect(node);
}

/** A dipper on a stone mid-stream: sharp "zit" calls cutting through the roar. */
function dipper(m: Mix): void {
  const { v, node } = creature(m, at(rand(-0.6, 0.6), rand(0.2, 0.4), -5));
  const f = rand(4800, 5600);
  let t = m.c.currentTime + 0.05;
  for (let i = 0; i < 2 + Math.floor(Math.random() * 4); i++) {
    syllable(v, node, t, rand(0.035, 0.05), f * rand(0.95, 1.05), CHIP, 0.07, 0.08);
    t += rand(0.12, 0.3);
  }
}

/** The pebble takes (5), rendered once and kept. */
function pebbleTake(c: BaseAudioContext, k: number): AudioBuffer {
  return cachedBuffer(c, `pebble:${k}`, () => {
    const r = prng(0x9eb + k * 7);
    const rd = renderParts(
      [
        { kind: "impact", material: "stone", size: 0.5 + r() * 0.5, hardness: 0.55, peak: 1, at: 0, damp: 0.6 },
        { kind: "impact", material: "stone", size: 0.5 + r() * 0.5, hardness: 0.5, peak: 0.5, at: 0.05 + r() * 0.08, damp: 0.6 },
      ],
      c.sampleRate,
      r,
      { lowCut: 200 },
    );
    return normaliseTo([rd.l], 0.9);
  });
}

/** A pebble knocked along the streambed by the current: a dull stone click, half under water. */
function pebble(m: Mix): void {
  const k = Math.floor(Math.random() * 5);
  const buf = pebbleTake(m.c, k);
  const { v, node } = creature(m, at(rand(-0.5, 0.5), rand(0.05, 0.25), -25));
  const t = m.c.currentTime + 0.05;
  const lp = v.filter("lowpass", rand(1600, 2600), 0.7);
  v.buffer(buf, t, t + buf.duration + 0.05, { rate: rand(0.9, 1.1) }).connect(lp).connect(v.gain(0.035)).connect(node);
}

/** A gust carrying spray across the pool: a wash of fine droplets moving past from one side. */
function sprayGust(m: Mix): void {
  const c = m.c;
  const fromLeft = Math.random() < 0.5;
  const dur = rand(3, 5);
  const t = c.currentTime + 0.05;
  const v = new Voice(c);
  const node = place(m, v, { az: fromLeft ? -70 : 70, el: 10, dist: 2.5, outdoor: true, to: { az: fromLeft ? 60 : -60, dist: 3 }, at: t, dur });
  const src = v.buffer(noiseBuffer(c, "white", 4, 22), t, t + dur + 0.05, { offset: Math.random() * 2 });
  const hp = v.filter("highpass", rand(3500, 5000), 0.6);
  const g = v.gain(0);
  rampCurve(g.gain, curve(24, (x) => 0.05 * Math.pow(Math.sin(Math.PI * x), 1.6)), t, dur);
  src.connect(hp).connect(g).connect(node);
}

/** The leafdrop takes (4), rendered once and kept. */
function leafdropTake(c: BaseAudioContext, k: number): AudioBuffer {
  return cachedBuffer(c, `leafdrop:${k}`, () => {
    const r = prng(0x1ef + k * 19);
    const rd = renderParts(
      [
        { kind: "thump", f: 95 + r() * 40, t60: 0.06, drop: 0.8, peak: 0.8, at: 0 },
        { kind: "noise", length: 0.012, peak: 0.6, shape: { type: "bandpass", f: 1500 + r() * 900, q: 1.1, rise: 0.04, fall: 2.2 }, at: 0 },
        { kind: "noise", length: 0.12, peak: 0.12, shape: { type: "bandpass", f: 3200, q: 1.5, rise: 0.1, fall: 1.8 }, at: 0.015 },
      ],
      c.sampleRate,
      r,
      { lowCut: 70 },
    );
    return normaliseTo([rd.l], 0.9);
  });
}

/** A fat drop off the canopy onto a broad leaf right beside you: a soft "thup" and the leaf's shiver. */
function leafDrop(m: Mix): void {
  const k = Math.floor(Math.random() * 4);
  const buf = leafdropTake(m.c, k);
  const { v, node } = creature(m, { ...at(rand(-0.9, 0.9), rand(0, 0.08), 0), el: rand(-20, 10) });
  const t = m.c.currentTime + 0.02;
  v.buffer(buf, t, t + buf.duration + 0.05, { rate: rand(0.92, 1.08) }).connect(v.gain(rand(0.05, 0.08))).connect(node);
}

/** Tree frogs somewhere in the wet dark: bursts of short, bright pulses, several answering each other. */
function treeFrogs(m: Mix): void {
  const frogs = 2 + Math.floor(Math.random() * 3);
  for (let j = 0; j < frogs; j++) {
    const { v, node } = creature(m, at(rand(-0.95, 0.95), rand(0.5, 0.85), rand(-5, 15)));
    const f = rand(1900, 2600);
    let t = m.c.currentTime + 0.05 + j * rand(0.3, 0.9);
    const n = 3 + Math.floor(Math.random() * 6);
    for (let i = 0; i < n; i++) {
      syllable(v, node, t, 0.03, f, (x) => 1 - 0.04 * x, 0.04, 0.15);
      t += rand(0.11, 0.16);
    }
  }
}

/** The litter takes (4), rendered once and kept. */
function litterTake(c: BaseAudioContext, k: number): AudioBuffer {
  return cachedBuffer(c, `litter:${k}`, () => [rustleData(c.sampleRate, 1.4, gustCurve(20, prng(0x11 + k), 0.9), prng(0x5ca + k * 3), 90)]);
}

/** Something small moving in the leaf litter close by: a few dry shuffles, then stillness. */
function undergrowth(m: Mix): void {
  const k = Math.floor(Math.random() * 4);
  const buf = litterTake(m.c, k);
  const { v, node } = creature(m, { ...at(rand(-0.9, 0.9), rand(0.02, 0.12), 0), el: -30 });
  const t = m.c.currentTime + 0.05;
  const lp = v.filter("lowpass", 5000, 0.6);
  v.buffer(buf, t, t + buf.duration + 0.05, { rate: rand(0.85, 1.05) }).connect(lp).connect(v.gain(0.07)).connect(node);
}

/** A toad far down by the water: a low, slow trill. */
function toad(m: Mix): void {
  const { v, node } = creature(m, at(rand(-0.8, 0.8), rand(0.6, 0.85), -10));
  const f = rand(950, 1250);
  let t = m.c.currentTime + 0.05;
  const n = 12 + Math.floor(Math.random() * 14);
  for (let i = 0; i < n; i++) {
    syllable(v, node, t, 0.025, f, (x) => 1 - 0.03 * x, 0.035 * Math.sin(Math.PI * (0.1 + (0.9 * i) / n)), 0.25);
    t += 0.045;
  }
}

/* ── Scenes ── */

function build(c: AudioContext, id: SceneId): Scene {
  const root = bus!;
  // The scene's own fade, in front of both the dry bus and its space, so a crossfade takes the reverb with it.
  const sv = new Voice(c);
  const dry = sv.gain(0);
  dry.connect(root.input);
  let wet: GainNode | null = null;
  if (root.sky) {
    wet = sv.gain(0);
    wet.connect(root.sky);
  }
  const m: Mix = { ...root, input: dry, sky: wet };
  const stops: (() => void)[] = [];
  let welldone = () => thrush(m, true);
  /** Takes this scene will need, rendered ahead in idle moments so none is ever rendered mid-scene. */
  const warm: (() => unknown)[] = [];
  const range = (n: number, f: (k: number) => unknown) => Array.from({ length: n }, (_, k) => () => f(k));
  /** The near field: small things close by. `k` stretches its gaps. */
  let near: (k: number) => (() => void)[] = () => [];
  switch (id) {
    case "forest": {
      // Wind high in the canopy (wide brown, pink and fine white air), and leaves nearer by.
      stops.push(bed(sv, m, "brown", "lowpass", [350, 800], 0.5, [0.25, 0.55], [3, 9], 2, 60));
      stops.push(bed(sv, m, "pink", "bandpass", [700, 1400], 0.6, [0.04, 0.12], [3, 8], 1.6, 45));
      stops.push(bed(sv, m, "white", "bandpass", [2600, 4200], 0.6, [0.006, 0.025], [2, 6], 1.1, 70));
      const leaves = (k: number) => cachedBuffer(c, `leaves:${k}`, () => [rustleData(c.sampleRate, 5, gustCurve(40, prng(0x1eaf + k), 0.5), prng(0x1eaf + k * 7), 50)]);
      warm.push(...range(4, leaves), ...range(3, (k) => drumTake(c, k)), ...range(4, (k) => twigTake(c, k)));
      stops.push(textureStream(m, leaves, 4, { level: () => 0.08, spread: 75, dist: [3, 9], el: [10, 40], overlap: 1 }));
      stops.push(every(5, 14, () => thrush(m), 2.5));
      stops.push(every(14, 34, () => warbler(m), 8));
      stops.push(every(40, 90, () => dove(m), 25));
      near = (k) => [every(16 * k, 40 * k, () => flyBy(m, "bee"), 5 * k), every(45 * k, 110 * k, () => woodpecker(m), 14 * k), every(20 * k, 50 * k, () => twigFall(m), 9 * k)];
      break;
    }
    case "waterfall": {
      // The fall itself: weight, body and spray, each breathing on its own, all around you.
      stops.push(bed(sv, m, "brown", "lowpass", [300, 480], 0.4, [0.45, 0.6], [4, 9], 2.2, 50));
      stops.push(bed(sv, m, "brown", "lowpass", [60, 80], 0.5, [0.22, 0.32], [5, 10], 2.5, 20));
      stops.push(bed(sv, m, "pink", "bandpass", [900, 1500], 0.45, [0.16, 0.26], [3, 7], 1.4, 60));
      stops.push(bed(sv, m, "white", "highpass", [3800, 5200], 0.3, [0.02, 0.045], [2, 5], 1, 75));
      const babble = (k: number) => cachedBuffer(c, `babble:${k}`, () => babbleTake(c.sampleRate, 0xbab + k * 101));
      warm.push(...range(5, babble), ...range(5, (k) => pebbleTake(c, k)));
      stops.push(textureStream(m, babble, 5, { level: () => 0.07, spread: 60, dist: [2, 6], el: [-10, 10] }));
      stops.push(every(10, 26, () => thrush(m), 6));
      near = (k) => [every(18 * k, 44 * k, () => dipper(m), 6 * k), every(6 * k, 16 * k, () => pebble(m), 3 * k), every(25 * k, 60 * k, () => sprayGust(m), 12 * k)];
      break;
    }
    case "rain": {
      // The shower (near and far), the deep green under it; its strength wanders and the drops follow.
      const strength = { v: 0.6 };
      stops.push(bed(sv, m, "pink", "bandpass", [2000, 3200], 0.4, [0.22, 0.4], [5, 14], 3, 70));
      stops.push(bed(sv, m, "pink", "lowpass", [900, 1400], 0.5, [0.1, 0.2], [6, 14], 3, 40));
      stops.push(bed(sv, m, "brown", "lowpass", [200, 320], 0.4, [0.2, 0.35], [6, 14], 3, 30));
      const drift = window.setInterval(() => (strength.v = Math.max(0.25, Math.min(1, strength.v + rand(-0.12, 0.12)))), 4000);
      stops.push(() => window.clearInterval(drift));
      const drops = (k: number) => cachedBuffer(c, `rain:${k}`, () => rainTake(c.sampleRate, k < 3 ? 70 : 140, 0x7a1 + k * 53));
      warm.push(...range(6, drops), ...range(4, (k) => eaveTake(c, k)), ...range(4, (k) => leafdropTake(c, k)));
      stops.push(textureStream(m, (k) => drops(strength.v > 0.6 ? 3 + k : k), 3, { level: () => 0.09 * (0.6 + strength.v * 0.6), spread: 80, dist: [1.5, 6], el: [-20, 30] }));
      // Two eaves dripping on their own irregular clocks.
      for (const pan of [-0.6, 0.45]) stops.push(every(0.8, 2.6, () => eaveDrip(m, at(pan, 0.15, 10)), rand(0.5, 2)));
      stops.push(every(50, 130, () => farThunder(m), 30));
      welldone = () => {
        const p = at(rand(-0.4, 0.4), 0.1, 10);
        for (let i = 0; i < 4; i++) window.setTimeout(() => eaveDrip(m, p), i * rand(110, 170));
      };
      near = (k) => [every(3 * k, 9 * k, () => leafDrop(m), 2 * k), every(30 * k, 70 * k, () => treeFrogs(m), 8 * k)];
      break;
    }
    case "night": {
      // Still air, a far chorus, crickets near and further off, a katydid, an owl across the valley.
      stops.push(bed(sv, m, "brown", "lowpass", [240, 380], 0.4, [0.2, 0.36], [5, 12], 3, 40));
      stops.push(treeCrickets(sv, m));
      ([
        [-0.55, 0.3, 9.1],
        [0.5, 0.45, 7.3],
        [0.1, 0.7, 11.7],
      ] as const).forEach(([pan, dist, secs], k) => {
        // Each cricket is its own take of a different length, looping: together they never line up the same way twice.
        const buf = cachedBuffer(c, `cricket:${k}`, () => [cricketsData(c.sampleRate, secs, 1, prng(0xc41c + k * 17))]);
        const src = sv.buffer(buf, c.currentTime + rand(0, 1), c.currentTime + 36000, { loop: true, rate: rand(0.98, 1.02) });
        const g = sv.gain(0.035 * (1 - dist * 0.4));
        src.connect(g).connect(place(m, sv, at(pan, dist, -10)));
      });
      warm.push(...range(4, (k) => litterTake(c, k)));
      stops.push(every(20, 45, () => katydid(m), 10));
      stops.push(every(45, 110, () => owl(m), 18));
      welldone = () => nightingale(m);
      near = (k) => [every(22 * k, 55 * k, () => flyBy(m, "moth"), 7 * k), every(14 * k, 34 * k, () => undergrowth(m), 10 * k), every(40 * k, 90 * k, () => toad(m), 20 * k)];
      break;
    }
    case "brown": {
      // Plain and steady: a low, even rumble with nothing in it to listen to.
      stops.push(bed(sv, m, "brown", "lowpass", [480, 520], 0.5, [0.62, 0.68], [8, 16], 4, 40));
      stops.push(bed(sv, m, "brown", "lowpass", [150, 170], 0.5, [0.22, 0.26], [8, 16], 4, 20));
      welldone = () => undefined;
      break;
    }
  }
  stops.push(idleEach(warm));
  stops.push(...near(2.4)); // sparse: this is company for work, not a show
  return {
    fade(to, tc) {
      const now = c.currentTime;
      for (const g of [dry, wet]) g?.gain.setTargetAtTime(to, now, tc);
    },
    welldone: () => welldone(),
    stop() {
      for (const s of stops) s();
      setTimeout(() => {
        sv.stop();
        sv.free();
      }, 100);
    },
  };
}

const loudness = () => volumeGain(wanted.volume) * (ducked ? 0.3 : 1);

function apply() {
  if (!wanted.scene && !ctx) return;
  const c = context();
  if (!c || !bus) return;
  const master = bus.master;
  const now = c.currentTime;
  master.gain.cancelScheduledValues(now);
  const old = scene;
  if (wanted.scene) {
    if (c.state !== "running") void c.resume().catch(() => undefined);
    // Unhurried: the place arrives the way you'd walk into it. Already there, it just follows the level.
    master.gain.setTargetAtTime(loudness(), now, old ? 0.25 : 0.9);
    if (sceneId === wanted.scene) return;
    if (old) {
      old.fade(0, 0.6);
      setTimeout(() => old.stop(), 3200);
    }
    scene = build(c, wanted.scene);
    sceneId = wanted.scene;
    scene.fade(SCENE_LEVEL, 1.1);
  } else {
    master.gain.setTargetAtTime(0, now, 0.45);
    scene = null;
    sceneId = null;
    setTimeout(() => {
      old?.stop();
      if (!scene && c.state === "running") void c.suspend().catch(() => undefined);
    }, 2200);
  }
}

/** What should be heard: a place or nothing, and how loud. Starting must come from a click (browsers insist). */
export function setPlace(next: PlaceId | null, volume: number): void {
  wanted = { scene: next, volume };
  apply();
}
/** Step back while someone speaks. */
export function setDucked(on: boolean): void {
  if (ducked === on) return;
  ducked = on;
  if (ctx && bus && scene) bus.master.gain.setTargetAtTime(loudness(), ctx.currentTime, on ? 0.12 : 0.6);
}
/** The place's own sound, for checking its level. */
export const listenIn = () => (ctx && bus ? { ctx, output: bus.output } : null);

let lastWellDone = 0;

/**
 * Something was finished: if a scene is playing, a creature close by answers once (a thrush in the
 * forest, a nightingale at night, heavy drips in the rain). At most once every 20 seconds.
 */
export function wellDone(): void {
  try {
    if (!scene || !ctx || ctx.state !== "running") return;
    const now = Date.now();
    if (now - lastWellDone < 20_000) return;
    lastWellDone = now;
    scene.welldone();
  } catch {
    /* never worth an error */
  }
}
