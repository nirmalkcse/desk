/**
 * A room's ambience, from real field recordings (tools/sound/places.py). Nothing here is synthesised except brown
 * noise, which is noise by nature.
 *
 *   - Each place is two real beds playing together: rain on forest leaves under a calm night rain; a forest edge
 *     recorded for Dolby Atmos under a deciduous wood at noon; a waterfall recorded as a full sphere under a distant
 *     creek; a night wood under quiet fields. Multichannel recordings arrive already rendered for headphones through a
 *     measured human head, so the place is around you, above and behind, not between your ears.
 *   - Each bed moves to a new spot in its recording every 20 to 40 seconds with a long, equal-power crossfade, and the
 *     two beds move on their own clocks: it never audibly loops.
 *   - Real moments now and then, each from somewhere around you: far thunder, an owl across the valley, a woodpecker.
 *     When a focus block ends, something nearby answers once (a bird; an owl at night).
 *
 * It starts only from a person's own click, fades in and out, and crossfades between places. It keeps playing while
 * the tab is hidden (in a study room, people work in other tabs); everything is scheduled seconds ahead for that.
 */
import { audio, output } from "../../lib/sound";

export type PlaceId = "forest" | "waterfall" | "rain" | "night" | "brown";
/** Gain for a volume setting: perceptual (squared). The beds are mastered near -27 LUFS: full volume is about -24. */
export const volumeGain = (v: number): number => 1.8 * Math.min(1, Math.max(0, v)) ** 2;

interface Bed { file: string; seconds: number }
interface Spot { kind: string; at: number; dur: number; az: number }
interface Manifest { places: Record<string, { beds: Bed[]; moments: { file: string | null; spots: Spot[] } }> }

/** When each place's moments come (seconds between, first after), and who answers a finished focus block. */
export const LIFE: Record<Exclude<PlaceId, "brown">, { every: Record<string, [number, number, number]>; answer: string }> = {
  rain: { every: { thunder: [70, 170, 35] }, answer: "bird" },
  forest: { every: { bird: [25, 70, 9], woodpecker: [70, 160, 40] }, answer: "bird" },
  waterfall: { every: { bird: [45, 110, 20] }, answer: "bird" },
  night: { every: { owls: [45, 120, 18] }, answer: "owls" },
};

const BASE = (typeof import.meta !== "undefined" && import.meta.env?.BASE_URL) || "/";
const url = (f: string) => `${BASE}sound/${f}`;
const rand = (a: number, b: number) => a + Math.random() * (b - a);

let master: GainNode | null = null;
let manifest: Promise<Manifest> | null = null;
const buffers = new Map<string, Promise<AudioBuffer>>();
let scene: Scene | null = null;
let sceneId: PlaceId | null = null;
let wanted: { scene: PlaceId | null; volume: number } = { scene: null, volume: 0.5 };
let ducked = false;

interface Scene { fade(to: number, tc: number): void; answer(): void; stop(): void }

function bus(): { c: AudioContext; m: GainNode } | null {
  const c = audio(), o = output();
  if (!c || !o) return null;
  if (!master) { master = c.createGain(); master.gain.value = 0; master.connect(o); }
  return { c, m: master };
}

const getManifest = () => (manifest ??= fetch(url("places.json")).then((r) => { if (!r.ok) throw new Error("places"); return r.json() as Promise<Manifest>; }).catch((e) => { manifest = null; throw e; }));

function buffer(c: AudioContext, f: string): Promise<AudioBuffer> {
  let p = buffers.get(f);
  if (!p) {
    p = fetch(url(`places/${f}`)).then((r) => r.arrayBuffer()).then((b) => new Promise<AudioBuffer>((ok, no) => { const q = c.decodeAudioData(b, ok, no); if (q) q.then(ok, no); }));
    p.catch(() => buffers.delete(f));
    buffers.set(f, p);
  }
  return p;
}

/** Calls `fn` after random gaps (seconds) until stopped. */
function every(min: number, max: number, first: number, fn: () => void): () => void {
  let timer = 0, live = true;
  const next = (gap: number) => { timer = window.setTimeout(() => { if (!live) return; fn(); next(rand(min, max)); }, gap * 1000); };
  next(first);
  return () => { live = false; window.clearTimeout(timer); };
}

/**
 * A bed that never loops: stretches of its recording at random spots, 20 to 40 s each, joined by 5 s equal-power
 * crossfades, scheduled 8 s ahead on the audio clock (a hidden tab's timers run only about once a second). Its level
 * drifts slowly within about 2 dB, the way a real place breathes.
 */
function bedStream(c: AudioContext, to: AudioNode, buf: AudioBuffer, level: number): () => void {
  const out = c.createGain(); out.gain.value = level; out.connect(to);
  const X = 5, dur = buf.duration;
  let horizon = c.currentTime + 0.05, live = true, timer = 0, first = true;
  const srcs: AudioBufferSourceNode[] = [];
  const curveIn = Float32Array.from({ length: 64 }, (_, i) => Math.sin((i / 63) * Math.PI / 2));
  const curveOut = Float32Array.from({ length: 64 }, (_, i) => Math.cos((i / 63) * Math.PI / 2));
  const tick = () => {
    if (!live) return;
    if (horizon < c.currentTime) horizon = c.currentTime + 0.05;
    while (horizon < c.currentTime + 8) {
      const len = Math.min(dur - 1, rand(20, 40)), off = rand(0, Math.max(0, dur - len - 0.5));
      const s = c.createBufferSource(), g = c.createGain();
      s.buffer = buf; s.connect(g); g.connect(out);
      const fin = first ? 2.5 : X;
      g.gain.setValueCurveAtTime(curveIn, horizon, fin);
      g.gain.setValueCurveAtTime(curveOut, horizon + len - X, X);
      s.start(horizon, off, len); s.stop(horizon + len + 0.05);
      s.onended = () => { try { s.disconnect(); g.disconnect(); } catch { /* gone */ } const i = srcs.indexOf(s); if (i >= 0) srcs.splice(i, 1); };
      srcs.push(s);
      horizon += len - X; first = false;
    }
    timer = window.setTimeout(tick, 1000);
  };
  tick();
  // the place breathes: a slow drift of about ±1 dB
  const drift = every(6, 14, 4, () => out.gain.setTargetAtTime(level * 10 ** (rand(-1, 1) / 20), c.currentTime, 3));
  return () => {
    live = false; window.clearTimeout(timer); drift();
    for (const s of srcs) try { s.stop(); } catch { /* ended */ }
    setTimeout(() => { try { out.disconnect(); } catch { /* gone */ } }, 200);
  };
}

/** One real moment from the place's set, sometimes mirrored left to right so it can come from either side. */
function moment(c: AudioContext, to: AudioNode, buf: AudioBuffer, spot: Spot, db = 0): void {
  const s = c.createBufferSource(), g = c.createGain(), t = c.currentTime + 0.05;
  s.buffer = buf; g.gain.value = 10 ** ((db + rand(-3, 0)) / 20);
  if (Math.random() < 0.5) {
    const split = c.createChannelSplitter(2), merge = c.createChannelMerger(2);
    s.connect(split); split.connect(merge, 0, 1); split.connect(merge, 1, 0); merge.connect(g);
  } else s.connect(g);
  g.connect(to);
  s.start(t, spot.at, spot.dur); s.stop(t + spot.dur + 0.05);
  s.onended = () => { try { s.disconnect(); g.disconnect(); } catch { /* gone */ } };
}

/** Brown noise, generated: two decorrelated loops either side, low-passed, steady and plain (nothing to listen to). */
function brownNoise(c: AudioContext, to: AudioNode): () => void {
  const stops: (() => void)[] = [];
  for (const side of [-1, 1]) {
    const n = c.sampleRate * 8, b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0);
    let last = 0, mean = 0;
    for (let i = 0; i < n; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; mean += d[i]; }
    mean /= n; for (let i = 0; i < n; i++) d[i] -= mean;
    const fade = Math.floor(c.sampleRate * 0.5); // a seamless loop: the end crossfades into the start
    for (let i = 0; i < fade; i++) { const k = i / fade; d[i] = d[i] * Math.sqrt(k) + d[n - fade + i] * Math.sqrt(1 - k); }
    const s = c.createBufferSource(); s.buffer = b; s.loop = true; s.loopEnd = (n - fade) / c.sampleRate;
    const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 500; lp.Q.value = 0.5;
    const hp = c.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 30; hp.Q.value = 0.5;
    const g = c.createGain(); g.gain.value = 0.16;
    const p = c.createStereoPanner(); p.pan.value = side * 0.6;
    s.connect(lp).connect(hp).connect(g).connect(p).connect(to); s.start(c.currentTime, Math.random() * 6);
    stops.push(() => { try { s.stop(); } catch { /* ended */ } setTimeout(() => { for (const x of [s, lp, hp, g, p]) try { x.disconnect(); } catch { /* gone */ } }, 100); });
  }
  return () => stops.forEach((f) => f());
}

function build(c: AudioContext, to: AudioNode, id: PlaceId): Scene {
  const own = c.createGain(); own.gain.value = 0; own.connect(to);
  const stops: (() => void)[] = [];
  let answer = () => {};
  let live = true;
  if (id === "brown") stops.push(brownNoise(c, own));
  else {
    void (async () => {
      const m = (await getManifest()).places[id];
      // the first bed starts the moment it arrives; the second joins when it does
      m.beds.forEach((b) => void buffer(c, b.file).then((buf) => { if (live) stops.push(bedStream(c, own, buf, 1)); }).catch(() => {}));
      if (!m.moments.file) return;
      const mb = await buffer(c, m.moments.file);
      if (!live) return;
      const life = LIFE[id], of = (k: string) => m.moments.spots.filter((s) => s.kind === k);
      let last: Spot | null = null;
      const pick = (k: string) => { const xs = of(k).filter((s) => s !== last); const s = xs[Math.floor(Math.random() * xs.length)] ?? of(k)[0]; last = s ?? null; return s; };
      for (const [k, [a, b, first]] of Object.entries(life.every)) stops.push(every(a, b, first, () => { const s = pick(k); if (s) moment(c, own, mb, s); }));
      answer = () => { const s = pick(life.answer); if (s) moment(c, own, mb, s, 2); };
    })().catch(() => {});
  }
  return {
    fade(v, tc) { own.gain.setTargetAtTime(v, c.currentTime, tc); },
    answer: () => answer(),
    stop() { live = false; for (const s of stops) s(); setTimeout(() => { try { own.disconnect(); } catch { /* gone */ } }, 300); },
  };
}

const loudness = () => volumeGain(wanted.volume) * (ducked ? 0.3 : 1);

function apply() {
  if (!wanted.scene && !master) return;
  const b = bus();
  if (!b) return;
  const { c, m } = b, now = c.currentTime, old = scene;
  m.gain.cancelScheduledValues(now);
  if (wanted.scene) {
    if (c.state !== "running") void c.resume().catch(() => undefined);
    // Unhurried: the place arrives the way you'd walk into it. Already there, it just follows the level.
    m.gain.setTargetAtTime(loudness(), now, old ? 0.25 : 0.9);
    if (sceneId === wanted.scene) return;
    if (old) { old.fade(0, 0.7); setTimeout(() => old.stop(), 3600); }
    scene = build(c, m, wanted.scene);
    sceneId = wanted.scene;
    scene.fade(1, 1.1);
  } else {
    m.gain.setTargetAtTime(0, now, 0.45);
    scene = null; sceneId = null;
    setTimeout(() => old?.stop(), 2600);
  }
}

/** What should be heard: a place or nothing, and how loud. Starting must come from a click (browsers insist). */
export function setPlace(next: PlaceId | null, volume: number): void { wanted = { scene: next, volume }; apply(); }
/** Step back while someone speaks. */
export function setDucked(on: boolean): void {
  if (ducked === on) return;
  ducked = on;
  if (master && scene) master.gain.setTargetAtTime(loudness(), master.context.currentTime, on ? 0.12 : 0.6);
}
/** The place's own sound, for checking its level. */
export const listenIn = () => (master ? { ctx: master.context as AudioContext, output: master as AudioNode } : null);

let lastWellDone = 0;
/** Something was finished: if a place is playing, something nearby answers once. At most once every 20 seconds. */
export function wellDone(): void {
  try {
    if (!scene) return;
    const now = Date.now();
    if (now - lastWellDone < 20_000) return;
    lastWellDone = now;
    scene.answer();
  } catch { /* never worth an error */ }
}
