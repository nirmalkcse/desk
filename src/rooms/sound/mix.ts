/**
 * The mixing and mastering bus every sound in the app plays through.
 *
 *   sources ─► per-sound layers (each carved into its own band)
 *           ─► spatialiser: air absorption (distance low-pass), distance level,
 *              HRTF PannerNode (azimuth, elevation; StereoPanner fallback)
 *           ─► dry bus ──────────────────────────────┐
 *           ─► sends: "room" (a small warm room for   │
 *              interface foley, ~0.5 s) and "sky" (a  │
 *              valley in the open air, ~4 s, dark,    │
 *              with late hillside echoes), each with  │
 *              distance-dependent pre-delay ──────────┤
 *                                                     ▼
 *   master glue: 22 Hz high-pass (no subsonic rumble, no DC), a gentle dip
 *   at 300 Hz (no mud), a broad -1.5 dB at 3.5 kHz (the ear's most
 *   sensitive, most tiring band), a soft cut of sibilance near 7 kHz,
 *   analogue warmth (a whisper of 4x-oversampled saturation), a soft-knee
 *   glue compressor, the volume, then a fast limiter and a soft clipper
 *   whose ceiling is -3 dBFS, so nothing ever clips or startles, whatever
 *   is playing at once. All EQ is gentle (Q under 1.3, no resonant peaks).
 *
 * Under the interface cues there is room tone: the air of a quiet room (HVAC-
 * like pink noise, high-passed) with a whisper of tape hiss, gated in only
 * while something sounds, at about -66 dBFS. Never heard on its own; it is
 * what makes a dry click sound like it happened somewhere.
 *
 * Impulse responses are synthesised: per-ear early reflections, then a tail
 * whose highs die faster than its lows (three bands, each with its own RT60).
 */
import { clamp, dbToGain, isLiteDevice, noiseBuffer, prng, Voice, type Rng } from "./dsp";

/* ── Impulse responses (pure) ────────────────────────────────────────── */

export interface ImpulseSpec {
  seconds: number;
  /** Silence before the first reflection (s). */
  pre: number;
  /** Early reflections: count, spread (s) and level. */
  early: { count: number; spread: number; level: number };
  /** RT60 (s) for lows (<350 Hz), mids and highs (>3.5 kHz). */
  rt: [number, number, number];
  /** Seconds for the diffuse tail to build. */
  onset: number;
  /** Discrete late echoes (a far wall, a hillside): time (s), level, darkness 0..1. */
  echoes?: readonly [number, number, number][];
  seed: number;
}

/** A small, warm, wood-panelled room for interface foley. */
export const ROOM: ImpulseSpec = { seconds: 0.9, pre: 0.012, early: { count: 10, spread: 0.028, level: 0.55 }, rt: [0.55, 0.45, 0.28], onset: 0.012, seed: 0x5eed };
/** A valley at night: no walls, a long dark tail, and the hills answering late. */
export const SKY: ImpulseSpec = {
  seconds: 4.6,
  pre: 0.035,
  early: { count: 5, spread: 0.12, level: 0.18 },
  rt: [4.2, 2.6, 1.1],
  onset: 0.22,
  echoes: [
    [0.29, 0.22, 0.4],
    [0.53, 0.15, 0.6],
    [0.87, 0.1, 0.8],
    [1.36, 0.06, 0.9],
  ],
  seed: 0x5ca1e,
};

/** Stereo impulse response samples for `spec`, energy-normalised. Pure. */
export function impulseData(sr: number, spec: ImpulseSpec, lite = false): [Float32Array, Float32Array] {
  const seconds = lite ? Math.min(spec.seconds, 2.4) : spec.seconds;
  const len = Math.max(8, Math.floor(sr * seconds));
  const out: [Float32Array, Float32Array] = [new Float32Array(len), new Float32Array(len)];
  const pre = Math.floor(sr * spec.pre);
  const kLo = 1 - Math.exp((-2 * Math.PI * 350) / sr);
  const kHi = 1 - Math.exp((-2 * Math.PI * 3500) / sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = out[ch];
    const r: Rng = prng(spec.seed + ch * 7919);
    // Early reflections, different in each ear (that is what makes a space wide), each slightly smeared.
    for (let k = 0; k < spec.early.count; k++) {
      const t = spec.pre + (k + 0.3 + r() * 0.7) * (spec.early.spread / spec.early.count);
      const at = Math.floor(t * sr);
      const g = spec.early.level * (1 - k / (spec.early.count + 1)) * (r() < 0.5 ? -1 : 1);
      for (let j = 0; j < 4 && at + j < len; j++) d[at + j] += g * [0.5, 0.3, 0.15, 0.05][j];
    }
    // Late echoes: short dark bursts.
    for (const [t, g, dark] of spec.echoes ?? []) {
      const at = Math.floor((t + (r() - 0.5) * 0.01) * sr);
      let lp = 0;
      const k = 0.5 - dark * 0.45;
      for (let j = 0; j < sr * 0.03 && at + j < len; j++) {
        lp += (r() * 2 - 1 - lp) * k;
        d[at + j] += lp * g * Math.exp(-j / (sr * 0.008));
      }
    }
    // The diffuse tail, split into three bands that each decay at their own rate.
    let lo = 0;
    let hiLp = 0;
    const [rLo, rMid, rHi] = spec.rt;
    for (let i = pre; i < len; i++) {
      const t = (i - pre) / sr;
      const w = r() * 2 - 1;
      lo += (w - lo) * kLo;
      hiLp += (w - hiLp) * kHi;
      const mid = hiLp - lo;
      const hi = w - hiLp;
      const e = lo * Math.exp((-6.9 * t) / rLo) * 1.4 + mid * Math.exp((-6.9 * t) / rMid) + hi * Math.exp((-6.9 * t) / rHi) * 0.7;
      d[i] += e * Math.min(1, t / Math.max(0.001, spec.onset)) * 0.6;
    }
    // A 30 ms fade at the very end: the tail never stops on a step.
    const fo = Math.min(len, Math.floor(sr * 0.03));
    for (let i = 0; i < fo; i++) d[len - 1 - i] *= i / fo;
  }
  let e = 0;
  for (const d of out) for (let i = 0; i < d.length; i++) e += d[i] * d[i];
  const norm = e > 0 ? 1 / Math.sqrt(e / 2) : 1;
  for (const d of out) for (let i = 0; i < d.length; i++) d[i] *= norm * 0.5;
  return out;
}

/* ── The bus ─────────────────────────────────────────────────────────── */

export interface Mix {
  c: BaseAudioContext;
  /** The dry bus (into the master glue). */
  input: GainNode;
  /** Sends into the small room and the open sky (null where convolution is unavailable). */
  room: AudioNode | null;
  sky: AudioNode | null;
  /** The volume stage. */
  master: GainNode;
  /** A slow device: fewer layers, simpler panning, shorter tails. */
  lite: boolean;
  /** Binaural panning is available (and worth its cost on this device). */
  hrtf: boolean;
  /** Room tone under the cues: open the gate until context time `until`. */
  air(until: number): void;
  /** The last node before the destination (for a level meter). */
  output: AudioNode;
}

export interface MixOptions {
  /** Linear volume (default 1). */
  volume?: number;
  /** Which spaces to build. Default both. */
  spaces?: readonly ("room" | "sky")[];
  /** A custom sky (the ambience uses a forest/valley of its own). */
  skySpec?: ImpulseSpec;
  /** Force the lite path. */
  lite?: boolean;
  /** Build the room-tone bed (interface cues). Default true. */
  roomTone?: boolean;
  /** Return levels of the spaces. */
  returns?: { room?: number; sky?: number };
}

/** The master's true-peak-ish ceiling: -3 dBFS. */
export const CEILING = 0.708;

/** A soft clipper curve: transparent below `knee`, then a tanh shoulder to `ceiling`. */
export function clipCurve(n = 2048, knee = 0.5, ceiling = CEILING): Float32Array {
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + (ceiling - knee) * Math.tanh((a - knee) / (ceiling - knee));
    c[i] = Math.sign(x) * Math.min(ceiling, y);
  }
  return c;
}

/**
 * Analogue warmth: a symmetric, very gentle saturation with unity gain for
 * small signals (transparent at interface levels; it only rounds peaks that
 * approach full scale).
 */
export function warmthCurve(n = 2048, drive = 1.25): Float32Array {
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(drive * x) / drive;
  }
  return c;
}

/**
 * Web Audio's DynamicsCompressor always adds automatic makeup gain (spec:
 * (1 / full-range gain)^0.6). Measured for our two settings and taken back
 * out right after each, so the bus has unity gain at normal levels and the
 * cues' levels mean what they say.
 */
export const GLUE_MAKEUP_DB = 5.16;
export const LIMITER_MAKEUP_DB = 3.42;

function biquad(c: BaseAudioContext, type: BiquadFilterType, f: number, q: number, gain = 0): BiquadFilterNode {
  const b = c.createBiquadFilter();
  b.type = type;
  b.frequency.value = f;
  b.Q.value = q;
  if (gain) b.gain.value = gain;
  return b;
}

function convolver(c: BaseAudioContext, spec: ImpulseSpec, lite: boolean, ret: number, into: AudioNode): AudioNode | null {
  try {
    if (typeof c.createConvolver !== "function") return null;
    const send = c.createGain();
    const conv = c.createConvolver();
    conv.normalize = false;
    const [l, r] = impulseData(c.sampleRate, spec, lite);
    const buf = c.createBuffer(2, l.length, c.sampleRate);
    buf.getChannelData(0).set(l);
    buf.getChannelData(1).set(r);
    conv.buffer = buf;
    // Keep the mud out of the tail: reverb below 140 Hz only blurs.
    const hp = biquad(c, "highpass", 140, 0.6);
    const back = c.createGain();
    back.gain.value = ret;
    send.connect(conv);
    conv.connect(hp);
    hp.connect(back);
    back.connect(into);
    return send;
  } catch {
    return null;
  }
}

/** Builds the bus on `c`, ending at `c.destination`. Never throws on partial implementations. */
export function buildMix(c: BaseAudioContext, o: MixOptions = {}): Mix {
  const lite = o.lite ?? isLiteDevice(c);
  const input = c.createGain();
  const glueIn = c.createGain();
  input.connect(glueIn);
  let head: AudioNode = glueIn;
  const chain = (n: AudioNode) => {
    head.connect(n);
    head = n;
  };
  chain(biquad(c, "highpass", 22, 0.5));
  chain(biquad(c, "peaking", 300, 0.9, -1.5));
  chain(biquad(c, "peaking", 3500, 0.8, -1.5));
  chain(biquad(c, "peaking", 7000, 1.2, -2.5));
  chain(biquad(c, "highshelf", 12000, 0.7, -1));
  try {
    if (typeof c.createWaveShaper === "function") {
      const w = c.createWaveShaper();
      w.curve = warmthCurve() as Float32Array<ArrayBuffer>;
      w.oversample = "4x";
      chain(w);
    }
  } catch {
    /* clean is fine */
  }
  if (typeof c.createDynamicsCompressor === "function") {
    const glue = c.createDynamicsCompressor();
    glue.threshold.value = -22;
    glue.ratio.value = 2.2;
    glue.knee.value = 12;
    glue.attack.value = 0.012;
    glue.release.value = 0.25;
    chain(glue);
    const back = c.createGain();
    back.gain.value = dbToGain(-GLUE_MAKEUP_DB);
    chain(back);
  }
  const master = c.createGain();
  master.gain.value = clamp(o.volume ?? 1, 0, 1);
  chain(master);
  if (typeof c.createDynamicsCompressor === "function") {
    const lim = c.createDynamicsCompressor();
    lim.threshold.value = -6;
    lim.knee.value = 0;
    lim.ratio.value = 20;
    lim.attack.value = 0.001;
    lim.release.value = 0.1;
    chain(lim);
    const back = c.createGain();
    back.gain.value = dbToGain(-LIMITER_MAKEUP_DB);
    chain(back);
  }
  try {
    if (typeof c.createWaveShaper === "function") {
      const clip = c.createWaveShaper();
      clip.curve = clipCurve() as Float32Array<ArrayBuffer>;
      clip.oversample = "4x";
      chain(clip);
    }
  } catch {
    /* the limiter alone holds */
  }
  head.connect(c.destination);

  const spaces = o.spaces ?? ["room", "sky"];
  const room = spaces.includes("room") ? convolver(c, ROOM, lite, o.returns?.room ?? 0.55, glueIn) : null;
  const sky = spaces.includes("sky") ? convolver(c, o.skySpec ?? SKY, lite, o.returns?.sky ?? 0.75, glueIn) : null;
  const hrtf = typeof c.createPanner === "function";
  const tone = o.roomTone === false ? null : new RoomTone(c, glueIn);
  return { c, input, room, sky, master, lite, hrtf, air: (until) => tone?.open(until), output: head };
}

/**
 * Room tone and a whisper of tape: two looped noise beds behind a gate.
 * Sources exist only while the gate is open (plus a short tail).
 */
class RoomTone {
  private voice: Voice | null = null;
  private gate: GainNode | null = null;
  private until = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(
    private readonly c: BaseAudioContext,
    private readonly out: AudioNode,
  ) {}
  open(until: number): void {
    try {
      const c = this.c;
      const now = c.currentTime;
      if (!this.voice || !this.gate) {
        const v = new Voice(c, () => {
          if (this.voice === v) {
            this.voice = null;
            this.gate = null;
          }
        });
        const gate = v.gain(0);
        gate.connect(this.out);
        // The room: HVAC-like pink air, nothing below 120 Hz or above 5 kHz.
        const air = v.buffer(noiseBuffer(c, "pink", 6, 3), now, now + 3600, { loop: true, offset: Math.random() * 5 });
        const hp = v.filter("highpass", 120, 0.6);
        const lp = v.filter("lowpass", 5000, 0.5);
        const ag = v.gain(dbToGain(-66));
        air.connect(hp).connect(lp).connect(ag).connect(gate);
        // Tape: a whisper of hiss up top.
        const hiss = v.buffer(noiseBuffer(c, "white", 3, 4), now, now + 3600, { loop: true, offset: Math.random() * 2 });
        const hh = v.filter("highpass", 5500, 0.6);
        const hg = v.gain(dbToGain(-78));
        hiss.connect(hh).connect(hg).connect(gate);
        this.voice = v;
        this.gate = gate;
        gate.gain.setValueAtTime(0, now);
      }
      const g = this.gate.gain;
      if (until > this.until || now > this.until) {
        g.cancelScheduledValues?.(now);
        g.setTargetAtTime(1, now, 0.03);
        g.setTargetAtTime(0, Math.max(now + 0.1, until), 0.25);
        this.until = until;
      }
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => this.close(), Math.max(0, (until - now) * 1000 + 2000));
    } catch {
      /* air is never worth an error */
    }
  }
  private close(): void {
    this.timer = null;
    const v = this.voice;
    if (!v) return;
    if (this.c.currentTime < this.until) return;
    this.voice = null;
    this.gate = null;
    v.stop();
    v.free();
  }
}

/* ── Placing a sound in space ────────────────────────────────────────── */

export interface Pos {
  /** Degrees, negative to the left. */
  az?: number;
  /** Degrees, positive above. */
  el?: number;
  /** Metres: 1 is at arm's length, 30 is across a valley. */
  dist?: number;
}

export interface Placement extends Pos {
  /** Send into the room (0..1). Default 0. */
  room?: number;
  /** Send into the sky. Default grows with distance when the sound is outdoors (`outdoor`). */
  sky?: number;
  outdoor?: boolean;
  /** Travel from this position to `to` over [at, at + dur] (context seconds). */
  to?: Pos;
  at?: number;
  dur?: number;
  /** Extra dry level (linear). */
  level?: number;
}

/** Air absorbs highs over distance: the cutoff (Hz) a sound `dist` metres away is heard through. */
export const airCutoff = (dist: number) => clamp(19000 * Math.exp(-Math.max(0, dist - 1) / 14), 1400, 19000);
/** Level with distance: gentler than the inverse law, so far things stay present but clearly far. */
export const distanceGain = (dist: number) => 1 / (1 + 0.09 * Math.max(0, dist - 1));

function xyz(p: Pos): [number, number, number] {
  const a = ((p.az ?? 0) * Math.PI) / 180;
  const e = ((p.el ?? 0) * Math.PI) / 180;
  return [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)];
}

/**
 * A node to connect a sound into: it will be heard from `p`, through the air
 * between, with its sends. All nodes belong to `v` and are freed with it.
 */
export function place(m: Mix, v: Voice, p: Placement = {}): AudioNode {
  const c = m.c;
  const input = v.gain(1);
  const dist = Math.max(1, p.dist ?? 1);
  const air = v.filter("lowpass", airCutoff(dist), 0.5);
  const level = v.gain(distanceGain(dist) * (p.level ?? 1));
  input.connect(air).connect(level);
  let head: AudioNode = level;
  const to = p.to;
  const at = p.at ?? c.currentTime;
  const dur = Math.max(0.01, p.dur ?? 0);
  if (to) {
    const d2 = Math.max(1, to.dist ?? dist);
    air.frequency.setValueAtTime(airCutoff(dist), at);
    air.frequency.exponentialRampToValueAtTime(airCutoff(d2), at + dur);
    level.gain.setValueAtTime(distanceGain(dist) * (p.level ?? 1), at);
    level.gain.linearRampToValueAtTime(distanceGain(d2) * (p.level ?? 1), at + dur);
  }
  try {
    if (m.hrtf) {
      const pn = v.node(c.createPanner());
      pn.panningModel = m.lite ? "equalpower" : "HRTF";
      pn.distanceModel = "inverse";
      pn.refDistance = 1;
      pn.rolloffFactor = 0; // distance is ours (air, level, wetness); the panner gives direction only
      const [x, y, z] = xyz(p);
      if (pn.positionX) {
        pn.positionX.setValueAtTime(x, at);
        pn.positionY.setValueAtTime(y, at);
        pn.positionZ.setValueAtTime(z, at);
        if (to) {
          const [x2, y2, z2] = xyz({ az: to.az ?? p.az, el: to.el ?? p.el });
          pn.positionX.linearRampToValueAtTime(x2, at + dur);
          pn.positionY.linearRampToValueAtTime(y2, at + dur);
          pn.positionZ.linearRampToValueAtTime(z2, at + dur);
        }
      } else pn.setPosition(x, y, z);
      head.connect(pn);
      head = pn;
    } else if (typeof c.createStereoPanner === "function") {
      const sp = v.node(c.createStereoPanner());
      const pan = (q: Pos) => clamp(Math.sin(((q.az ?? 0) * Math.PI) / 180), -1, 1);
      sp.pan.setValueAtTime(pan(p), at);
      if (to) sp.pan.linearRampToValueAtTime(pan({ az: to.az ?? p.az }), at + dur);
      head.connect(sp);
      head = sp;
    }
  } catch {
    /* centred is fine */
  }
  head.connect(m.input);
  const room = p.room ?? 0;
  if (m.room && room > 0) {
    const s = v.gain(room);
    head.connect(s).connect(m.room);
  }
  const skyAmt = p.sky ?? (p.outdoor ? clamp(0.12 + dist / 40, 0, 0.9) : 0);
  if (m.sky && skyAmt > 0) {
    const s = v.gain(skyAmt);
    // The nearer the source, the longer the gap before the space answers.
    const gap = clamp(0.03 - dist * 0.0008, 0, 0.03);
    if (gap > 0.002 && typeof c.createDelay === "function") {
      const dl = v.node(c.createDelay(0.1));
      dl.delayTime.value = gap;
      head.connect(dl).connect(s).connect(m.sky);
    } else head.connect(s).connect(m.sky);
  }
  return input;
}

/* ── A field of shared emitters, for granular sound (many tiny events) ── */

export interface Field {
  /** A shared emitter near (az, el, dist): fifty grains cost a handful of panners, not fifty. */
  at(az: number, el?: number, dist?: number): AudioNode;
}

const fields = new WeakMap<Mix, Map<string, Field>>();

/** The persistent emitter grid for `m` under `name` (each emitter lives as long as the mix). */
export function field(m: Mix, name: string, sends: { room?: number; sky?: number; outdoor?: boolean } = {}): Field {
  let byName = fields.get(m);
  if (!byName) {
    byName = new Map();
    fields.set(m, byName);
  }
  const have = byName.get(name);
  if (have) return have;
  const grid = new Map<string, AudioNode>();
  const keep = new Voice(m.c); // never freed: the grid is bounded (at most 9 × 4 × 5 emitters)
  const f: Field = {
    at(az, el = 0, dist = 1.5) {
      const A = Math.round(clamp(az, -80, 80) / 20) * 20;
      const E = Math.round(clamp(el, -30, 60) / 30) * 30;
      const D = Math.round(clamp(dist, 1, 3) * 2) / 2;
      const key = `${A}:${E}:${D}`;
      const hit = grid.get(key);
      if (hit) return hit;
      const node = place(m, keep, { az: A, el: E, dist: D, room: sends.room, sky: sends.sky, outdoor: sends.outdoor });
      grid.set(key, node);
      return node;
    },
  };
  byName.set(name, f);
  return f;
}
