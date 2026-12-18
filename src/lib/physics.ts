/**
 * Motion that behaves like objects: springs you can interrupt, momentum you can project, edges that give.
 * Adapted from second-nature's physics.js (MIT, github.com/nirmalkcse/second-nature).
 *
 * Units: positions in px, velocities in px per SECOND, durations in seconds unless a name says Ms.
 * The maths is pure; animate() needs requestAnimationFrame.
 */

const TAU = Math.PI * 2
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi)

export interface Spring { mass: number; stiffness: number; damping: number; dampingRatio: number; duration: number; bounce: number }

/** A spring from how long it feels (s) and how much it overshoots (0 none, 0.15 a little, 0.3 clearly). */
export function springFromBounce(duration = 0.5, bounce = 0): Spring {
  const d = Math.max(duration, 0.01), b = clamp(bounce, -0.99, 0.99)
  const stiffness = (TAU / d) ** 2, dampingRatio = b >= 0 ? 1 - b : 1 / (1 + b)
  return { mass: 1, stiffness, damping: dampingRatio * 2 * Math.sqrt(stiffness), dampingRatio, duration: d, bounce: b }
}

/** Named springs, by role. Bounce only where a person supplied the energy (release). */
export const SPRINGS = {
  micro: springFromBounce(0.2, 0), // toggles, ticks, press release
  swift: springFromBounce(0.3, 0), // menus, popovers, slips
  smooth: springFromBounce(0.45, 0), // sheets, pages, the drawer
  release: springFromBounce(0.4, 0.18), // after a drag or a flick
} as const

/** Exact state of a spring at time t (s), so frame rate never changes the motion and it can be caught mid-flight. */
export function springAt(t: number, { from = 0, to = 1, velocity = 0, spring = SPRINGS.smooth }: { from?: number; to?: number; velocity?: number; spring?: Spring } = {}) {
  const { mass, stiffness, damping } = spring
  const w0 = Math.sqrt(stiffness / mass), zeta = damping / (2 * Math.sqrt(stiffness * mass)), x0 = from - to, v0 = velocity
  let x: number, v: number
  if (zeta < 1 - 1e-6) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta), a = zeta * w0, B = (v0 + a * x0) / wd, e = Math.exp(-a * t), c = Math.cos(wd * t), s = Math.sin(wd * t)
    x = e * (x0 * c + B * s); v = e * ((B * wd - a * x0) * c - (a * B + x0 * wd) * s)
  } else if (zeta <= 1 + 1e-6) {
    const B = v0 + w0 * x0, e = Math.exp(-w0 * t)
    x = (x0 + B * t) * e; v = (B - w0 * (x0 + B * t)) * e
  } else {
    const s = Math.sqrt(zeta * zeta - 1), r1 = -w0 * (zeta - s), r2 = -w0 * (zeta + s), c1 = (v0 - r2 * x0) / (r1 - r2), c2 = x0 - c1, e1 = Math.exp(r1 * t), e2 = Math.exp(r2 * t)
    x = c1 * e1 + c2 * e2; v = c1 * r1 * e1 + c2 * r2 * e2
  }
  return { value: to + x, velocity: v }
}

/** Past an edge, follow less the further you pull; never more than `dimension`. */
export function rubberband(overshoot: number, dimension: number, coefficient = 0.55) {
  if (!(dimension > 0) || overshoot === 0) return 0
  const x = Math.abs(overshoot)
  return Math.sign(overshoot) * (1 - 1 / ((x * coefficient) / dimension + 1)) * dimension
}

/** 1:1 inside [min, max], giving way progressively outside it. */
export function rubberbandClamp(value: number, min: number, max: number, dimension = max - min, coefficient = 0.55) {
  const dim = dimension > 0 ? dimension : 1
  if (value < min) return min - rubberband(min - value, dim, coefficient)
  if (value > max) return max + rubberband(value - max, dim, coefficient)
  return value
}

/** How far momentum carries something released at `velocity` px/s (scroll-view deceleration, per ms). */
export const project = (velocity: number, rate = 0.998) => ((velocity / 1000) * rate) / (1 - rate)

/** The stop closest to `value`. */
export const nearest = (points: number[], value: number) => points.reduce((b, p) => (Math.abs(p - value) < Math.abs(b - value) ? p : b), points[0])

/** Progress a gesture *will* have made: distance plus a short look ahead at its speed, over the track. */
export const projectedProgress = (distance: number, velocity: number, track: number, lookahead = 0.3) => (track > 0 ? (distance + velocity * lookahead) / track : 0)

/** Release speed from the last ~100 ms of movement; a finger that rested before lifting meant to drop, not throw. */
export class VelocityTracker {
  private s: number[] = []
  constructor(private windowMs = 100, private staleMs = 60) {}
  reset() { this.s.length = 0 }
  add(value: number, timeMs = performance.now()) {
    const s = this.s; s.push(value, timeMs)
    while (s.length > 4 && timeMs - s[1] > this.windowMs) s.splice(0, 2)
  }
  velocity(atMs = performance.now()) {
    const s = this.s; if (s.length < 4) return 0
    const last = s[s.length - 1]; if (atMs - last > this.staleMs) return 0
    const dt = last - s[1]; return dt > 0 ? ((s[s.length - 2] - s[0]) / dt) * 1000 : 0
  }
}

export const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

export interface Motion { readonly value: number; readonly velocity: number; readonly done: boolean; finished: Promise<boolean>; retarget(to: number, velocity?: number): Motion; stop(): { value: number; velocity: number } }

/**
 * Drive a value with a spring. Interruptible: retarget() changes its mind keeping its speed; stop() hands the
 * live state to whatever takes over (a finger). Under reduced motion the spring loses its bounce.
 */
export function animate({ from = 0, to = 1, velocity = 0, spring = SPRINGS.smooth, onUpdate, onComplete, restDelta = 0.5, restSpeed = 10 }:
  { from?: number; to?: number; velocity?: number; spring?: Spring; onUpdate: (v: number, velocity: number) => void; onComplete?: (v: number) => void; restDelta?: number; restSpeed?: number }): Motion {
  const s = reducedMotion() && spring.bounce > 0 ? springFromBounce(spring.duration, 0) : spring
  let origin = from, target = to, v0 = velocity, t0 = performance.now(), frame = 0, done = false, current = { value: from, velocity }
  let resolve!: (b: boolean) => void
  const finished = new Promise<boolean>(r => (resolve = r))
  const sync = () => { if (!done) current = springAt((performance.now() - t0) / 1000, { from: origin, to: target, velocity: v0, spring: s }); return current }
  const tick = () => {
    if (done) return
    sync()
    if (Math.abs(current.value - target) <= restDelta && Math.abs(current.velocity) <= restSpeed) {
      current = { value: target, velocity: 0 }; done = true; onUpdate(target, 0); onComplete?.(target); resolve(true); return
    }
    onUpdate(current.value, current.velocity); frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
  const m: Motion = {
    finished,
    get value() { return sync().value },
    get velocity() { return sync().velocity },
    get done() { return done },
    retarget(next, nextVelocity) {
      const live = sync(); origin = live.value; v0 = nextVelocity ?? live.velocity; target = next; t0 = performance.now()
      if (done) { done = false; frame = requestAnimationFrame(tick) }
      return m
    },
    stop() { const live = sync(); if (!done) { done = true; cancelAnimationFrame(frame); resolve(false) } return live },
  }
  return m
}
