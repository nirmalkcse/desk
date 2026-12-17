/**
 * Foley: the physical actions behind every interface sound, rendered to
 * buffers. A sound is a list of parts, each one thing that physically
 * happens:
 *
 *   impact    two things meet: a contact transient (the noise of the touch
 *             itself, brighter for a harder contact) and the struck body's
 *             own vibration modes, measured from real objects (a hardwood
 *             piece, a desk top, a river stone, a ceramic cup, a glass marble,
 *             a metal disc, a plastic switch housing, a loose metal latch, a
 *             padded thud). Modes are inharmonic and heavily damped, the way
 *             objects are and instruments are not; sizes are continuous, never
 *             tuned to a scale.
 *   noise     air, paper, cloth: shaped noise through a swept filter, with
 *             grit (the random roughness of a surface).
 *   bubble    water: the Minnaert resonance of a trapped bubble, rising.
 *   rattle    a sequence of impacts that bounce and settle with shrinking
 *             intervals and levels (a marble bouncing, a loose latch, a medal
 *             wobbling flat), each hit slightly detuned from the last.
 *   friction  a slide: a rub of filtered noise plus stick-slip catches.
 *   grit      sparse micro-impacts (a crumb, sand under the object).
 *   thump     weight: a short sine whose pitch falls (the body of a heavy
 *             contact, felt more than heard), kept mono and centred, high-
 *             passed at 28 Hz and out of the reverb, so it is tight, never mud.
 *
 * renderParts() turns parts into a stereo dry pair and a mono room send,
 * finished (low cut, DC block, fades, NaN-free). It is pure given its random
 * source, so tests can render every cue in Node and measure it.
 */
import { addBubble, addFriction, addGrit, addMode, addNoise, clamp, finish, lengthFor, SVF, type NoiseShape, type Rng } from "./dsp";

export type Material = "wood" | "table" | "stone" | "ceramic" | "glass" | "metal" | "plastic" | "latch" | "felt";

export interface MaterialSpec {
  /** Fundamental (Hz) of a typical piece (size 1). Bigger pieces are lower. */
  base: number;
  /** [frequency ratio, level, decay multiplier] per mode. */
  modes: readonly (readonly [number, number, number])[];
  /** Seconds for the fundamental to fall 60 dB at size 1. */
  t60: number;
  /** The contact transient: band centre (Hz), Q, length (s), level relative to the body. */
  contact: { f: number; q: number; len: number; level: number };
  /** Degenerate-mode beating (Hz) for round bodies. */
  beat?: number;
}

/** Mode tables trimmed from measurements of the real objects. */
export const MATERIALS: Readonly<Record<Material, MaterialSpec>> = {
  // A small hardwood piece (a domino, a game piece): dry, short, woody.
  wood: { base: 520, modes: [[1, 1, 1], [2.42, 0.55, 0.55], [4.61, 0.3, 0.32], [7.3, 0.12, 0.2]], t60: 0.07, contact: { f: 2600, q: 1, len: 0.004, level: 0.45 } },
  // A desk top: a broad, low, damped body under whatever lands on it.
  table: { base: 150, modes: [[1, 1, 1], [1.58, 0.7, 0.8], [2.31, 0.5, 0.6], [3.9, 0.25, 0.35], [6.1, 0.1, 0.2]], t60: 0.09, contact: { f: 1700, q: 0.8, len: 0.006, level: 0.4 } },
  // A river stone: hard, high, almost no ring.
  stone: { base: 2300, modes: [[1, 1, 1], [1.63, 0.7, 0.8], [2.52, 0.45, 0.55], [3.91, 0.2, 0.35]], t60: 0.03, contact: { f: 5000, q: 0.9, len: 0.002, level: 0.7 } },
  // A ceramic cup: a short, round ring with a slow shimmer.
  ceramic: { base: 1350, modes: [[1, 1, 1], [2.11, 0.5, 0.75], [3.48, 0.28, 0.55], [5.02, 0.12, 0.38]], t60: 0.4, contact: { f: 4200, q: 1, len: 0.002, level: 0.35 }, beat: 1.6 },
  // A glass marble or thick glass: bright, brief.
  glass: { base: 3000, modes: [[1, 1, 1], [2.76, 0.4, 0.6], [5.4, 0.16, 0.35]], t60: 0.09, contact: { f: 6500, q: 1.2, len: 0.0015, level: 0.4 } },
  // A metal disc (a coin, a medal): the free plate's inharmonic modes, beating.
  metal: { base: 1750, modes: [[1, 1, 1], [1.73, 0.55, 0.9], [2.33, 0.45, 0.8], [3.91, 0.18, 0.55], [5.2, 0.08, 0.4]], t60: 1.4, contact: { f: 5200, q: 1, len: 0.0015, level: 0.3 }, beat: 0.7 },
  // A plastic switch housing: a click with almost no body.
  plastic: { base: 2400, modes: [[1, 1, 1], [1.86, 0.6, 0.5], [3.2, 0.35, 0.3]], t60: 0.012, contact: { f: 5500, q: 0.8, len: 0.0012, level: 0.8 } },
  // A small loose metal part (a latch, a spring clip).
  latch: { base: 3200, modes: [[1, 1, 1], [2.6, 0.5, 0.6], [4.4, 0.25, 0.4]], t60: 0.035, contact: { f: 7000, q: 1, len: 0.001, level: 0.6 } },
  // A padded thud: a fist on a cushion, a heavy book on a desk. Weight, no ring.
  felt: { base: 95, modes: [[1, 1, 1], [1.9, 0.4, 0.5], [3.1, 0.15, 0.3]], t60: 0.06, contact: { f: 600, q: 0.6, len: 0.012, level: 0.6 } },
};

interface Placed {
  /** Seconds after the sound starts. */
  at: number;
  /** Linear peak of this part. */
  peak: number;
  /** -1 (left) to 1 (right). */
  pan?: number;
  /** Room send, 0..1. */
  room?: number;
}

export interface Impact extends Placed {
  kind: "impact";
  material: Material;
  /** 1 is a typical piece; 2 is twice as big (lower, longer). */
  size: number;
  /** Contact stiffness 0 (soft, dark) to 1 (hard, bright). */
  hardness: number;
  /** Decay multiplier: < 1 when held or resting on felt, > 1 when free. */
  damp?: number;
}

export interface Noise extends Placed {
  kind: "noise";
  length: number;
  shape: NoiseShape;
}

export interface Bubble extends Placed {
  kind: "bubble";
  f: number;
  t60: number;
  rise?: number;
}

export interface Rattle extends Placed {
  kind: "rattle";
  material: Material;
  size: number;
  hardness: number;
  count: number;
  /** First interval (s). */
  gap: number;
  /** Each interval is the last times this (< 1 settles faster, like a bounce or a wobble). */
  ratio: number;
  /** Each hit's level is the last times this. */
  fade: number;
  /** Random size spread per hit (0.05 = ±5%): loose parts never repeat exactly. */
  detune?: number;
  damp?: number;
}

export interface Friction extends Placed {
  kind: "friction";
  length: number;
  f: number;
  to?: number;
  rate: number;
  rateTo?: number;
}

export interface Grit extends Placed {
  kind: "grit";
  length: number;
  count: number;
  band: [number, number];
}

export interface Thump extends Placed {
  kind: "thump";
  /** Starting frequency (Hz), 30 to 140. */
  f: number;
  /** Seconds to fall 60 dB (UI: 0.03 to 0.12; booms longer). */
  t60: number;
  /** Pitch ratio over the decay (< 1 falls). Default 0.7. */
  drop?: number;
}

export type Part = Impact | Noise | Bubble | Rattle | Friction | Grit | Thump;

/** Seconds a part keeps sounding after its onset. Pure. */
export function partLength(p: Part): number {
  switch (p.kind) {
    case "impact": {
      const m = MATERIALS[p.material];
      return Math.min(6, m.t60 * Math.pow(p.size, 0.6) * (p.damp ?? 1) * 1.7 + m.contact.len * 2);
    }
    case "noise":
      return p.length;
    case "bubble":
    case "thump":
      return p.t60 * 1.2;
    case "rattle": {
      let t = 0;
      let g = p.gap;
      for (let i = 1; i < p.count; i++) {
        t += g;
        g *= p.ratio;
      }
      return t + partLength({ kind: "impact", material: p.material, size: p.size, hardness: p.hardness, damp: p.damp, at: 0, peak: p.peak });
    }
    case "friction":
    case "grit":
      return p.length;
  }
}

/** When the last part falls silent. Pure. */
export const duration = (parts: readonly Part[]) => parts.reduce((m, p) => Math.max(m, p.at + partLength(p)), 0);

function renderImpact(d: Float32Array, sr: number, start: number, material: Material, size: number, hardness: number, damp: number, peak: number, r: Rng, maxModes: number): void {
  const m = MATERIALS[material];
  const h = clamp(hardness, 0, 1);
  const f0 = m.base / Math.max(0.05, size);
  const t60 = m.t60 * Math.pow(size, 0.6) * damp;
  const modes = m.modes.slice(0, maxModes).map(([ratio, lvl, mul], k) => [ratio, k ? lvl * Math.pow(0.3 + 0.7 * h, k) : lvl, mul] as const);
  const sum = modes.reduce((s, [, a]) => s + a, 0) || 1;
  const attack = 0.0003 + 0.0025 * (1 - h);
  for (const [ratio, lvl, mul] of modes) addMode(d, sr, start, f0 * ratio, (peak * lvl) / sum, t60 * mul, attack, m.beat ? m.beat * (0.6 + ratio * 0.25) : 0);
  const c = m.contact;
  addNoise(d, sr, start, c.len * (1.5 - h), peak * c.level * (0.4 + 0.8 * h), { type: "bandpass", f: c.f * (0.6 + 0.8 * h), q: c.q, rise: 0.08, fall: 2.5 }, r);
}

function renderPart(p: Part, sr: number, r: Rng, maxModes: number): Float32Array {
  const d = new Float32Array(lengthFor(sr, partLength(p)));
  switch (p.kind) {
    case "impact":
      renderImpact(d, sr, 0, p.material, p.size, p.hardness, p.damp ?? 1, p.peak, r, maxModes);
      break;
    case "noise":
      addNoise(d, sr, 0, p.length, p.peak, p.shape, r);
      break;
    case "bubble":
      addBubble(d, sr, 0, p.f, p.peak, p.t60, p.rise ?? 1.6);
      break;
    case "thump":
      addBubble(d, sr, 0, p.f, p.peak, p.t60, p.drop ?? 0.7);
      break;
    case "rattle": {
      let t = 0;
      let g = p.gap;
      let a = p.peak;
      for (let i = 0; i < p.count; i++) {
        const size = p.size * (1 + (p.detune ?? 0.04) * (r() * 2 - 1));
        renderImpact(d, sr, t, p.material, size, p.hardness * (1 - 0.3 * (i / p.count)), p.damp ?? 1, a, r, Math.min(3, maxModes));
        t += g * (0.92 + 0.16 * r());
        g *= p.ratio;
        a *= p.fade;
      }
      break;
    }
    case "friction":
      addFriction(d, sr, 0, p.length, p.peak, { f: p.f, to: p.to, rate: p.rate, rateTo: p.rateTo }, r);
      break;
    case "grit":
      addGrit(d, sr, 0, p.length, p.peak, p.count, p.band, r);
      break;
  }
  return d;
}

export interface Rendered {
  /** Dry stereo. */
  l: Float32Array;
  r: Float32Array;
  /** Mono send into the room. */
  wet: Float32Array;
  seconds: number;
}

export interface RenderOptions {
  /** Low cut (Hz) on the finished sound: no mud in the interface. Default 120. */
  lowCut?: number;
  /** Fewer modes per body on slow devices. */
  lite?: boolean;
}

/** Renders parts to buffers. Pure for a given random source. */
export function renderParts(parts: readonly Part[], sr: number, r: Rng, o: RenderOptions = {}): Rendered {
  const seconds = duration(parts) + 0.03;
  const n = lengthFor(sr, seconds);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const W = new Float32Array(n);
  /** The weight layer: mono, centred, dry, cut only below 28 Hz. */
  const T = new Float32Array(n);
  const maxModes = o.lite ? 3 : 6;
  for (const p of parts) {
    const d = renderPart(p, sr, r, maxModes);
    const i0 = Math.max(0, Math.round(p.at * sr));
    if (p.kind === "thump") {
      const len = Math.min(d.length, n - i0);
      for (let i = 0; i < len; i++) T[i0 + i] += d[i];
      continue;
    }
    const pan = clamp(p.pan ?? 0, -1, 1);
    // Constant power.
    const gl = Math.cos(((pan + 1) * Math.PI) / 4);
    const gr = Math.sin(((pan + 1) * Math.PI) / 4);
    const send = clamp(p.room ?? 0.12, 0, 1);
    const len = Math.min(d.length, n - i0);
    for (let i = 0; i < len; i++) {
      const v = d[i];
      L[i0 + i] += v * gl * Math.SQRT2;
      R[i0 + i] += v * gr * Math.SQRT2;
      W[i0 + i] += v * send;
    }
  }
  const cut = o.lowCut ?? 120;
  for (const d of [L, R, W]) {
    if (cut > 20) {
      const f = new SVF(sr, "highpass");
      f.set(cut, 0.6);
      for (let i = 0; i < d.length; i++) d[i] = f.run(d[i]);
    }
    finish(d, sr, 0.0005, 0.01);
  }
  const sub = new SVF(sr, "highpass");
  sub.set(28, 0.6);
  for (let i = 0; i < n; i++) T[i] = sub.run(T[i]);
  finish(T, sr, 0.0005, 0.01);
  for (let i = 0; i < n; i++) {
    L[i] += T[i];
    R[i] += T[i];
  }
  return { l: L, r: R, wet: W, seconds };
}

/**
 * Humanising: no two plays are identical, as no two real touches are. Each
 * part's size (±4%), level (±8%), hardness (±0.05), filter (±5%) and onset
 * (0 to +2 ms, never for the first part, which stays on the beat) move a
 * little. Pure for a given random source.
 */
export function humanise(parts: readonly Part[], r: Rng): Part[] {
  const j = (x: number) => (r() * 2 - 1) * x;
  return parts.map((p, i) => {
    const at = i === 0 || p.at === 0 ? p.at : p.at + r() * 0.002;
    const peak = p.peak * (1 + j(0.08));
    switch (p.kind) {
      case "impact":
      case "rattle":
        return { ...p, at, peak, size: p.size * (1 + j(0.04)), hardness: clamp(p.hardness + j(0.05), 0, 1) };
      case "noise":
        return { ...p, at, peak, shape: { ...p.shape, f: p.shape.f * (1 + j(0.05)), to: p.shape.to === undefined ? undefined : p.shape.to * (1 + j(0.05)) } };
      case "bubble":
        return { ...p, at, peak, f: p.f * (1 + j(0.05)) };
      case "friction":
        return { ...p, at, peak, f: p.f * (1 + j(0.05)) };
      case "grit":
        return { ...p, at, peak };
      case "thump":
        return { ...p, at, peak, f: p.f * (1 + j(0.03)) };
    }
  });
}
