/*
 * One sheet of paper, simulated. A grid of points joined so it bends but doesn't stretch
 * (position-based dynamics in small steps). Pure numbers: no DOM, no drawing.
 *
 * What makes it behave like a sticky note:
 *  - The glued strip is fixed to the desk. Nothing but a real pull can move it, and then it
 *    lets go point by point, so it peels.
 *  - Paper is light and broad, so air matters more than weight: it trails, flutters and settles.
 *  - Put down, the strip grabs first and the rest falls after it.
 * World units are notes (1 = its width), y up, z towards you, the desk at z = 0.
 */
import { GLUE, restPoint, type Curl } from './shape'

export const N = 16, W = N + 1, COUNT = W * W, STEP = 1 / 720
const STRIP = Math.floor(GLUE * N + 1e-6) // last glued row
export type Phase = 'stuck' | 'held' | 'landing'

type Vec = [number, number, number]
interface Link { a: number; b: number; len: number; k: number }
interface Bend { a: number; m: number; c: number; h: number; k: number }

export class Sheet {
  p = new Float64Array(COUNT * 3)
  v = new Float64Array(COUNT * 3)
  /** Facing, per point. */
  n = new Float64Array(COUNT * 3)
  /** Its own shape, lying untouched. */
  rest = new Float64Array(COUNT * 3)
  /** Where every point belongs on the desk right now. */
  home = new Float64Array(COUNT * 3)
  stuck = new Uint8Array(COUNT)
  phase: Phase = 'stuck'
  /** Middle and angle (radians) of the place it's stuck, or going to be. */
  cx = 0; cy = 0; angle = 0
  /** A pointer near the paper: lifts the loose part under it, or presses it flat. */
  touch: { x: number; y: number; lift: number } | null = null
  /** Where the touch has got to: it eases after the pointer, so nothing about the paper is sudden. */
  private soft = { x: 0, y: 0, lift: 0 }
  wind: Vec = [0, 0, 0]
  /** Held flat to be written on. */
  hush = false
  /** How many glued points let go since last asked (for the sound of it). */
  peeled = 0
  time = 0
  private q = new Float64Array(COUNT * 3)
  private pull = new Float64Array(COUNT)
  private grip = new Int16Array(COUNT).fill(-1)
  private gripAt: { i: number; o: Vec }[] = []
  private hold: { x: number; y: number; z: number; a: number; tx: number; ty: number } | null = null
  private aim: typeof this.hold = null
  private from: Vec = [0, 0, 0]
  private ease = 1
  private landAt = 0
  private owed = 0
  /** How long nobody and nothing has been moving it. */
  private alone = 0
  /** How much it gives, 0 to 1: see step(). */
  private give = 0
  /** Glued points still holding while you pull. */
  private held = 0
  private links: Link[] = []
  private bends: Bend[] = []
  private seed: number

  constructor(curl: Curl, cx: number, cy: number, angle: number, seed = 1) {
    this.seed = seed
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) this.rest.set(restPoint(curl, i / N, j / N), (j * W + i) * 3)
    this.build()
    this.place(cx, cy, angle)
    this.p.set(this.home); this.q.set(this.home)
    for (let i = 0; i < (STRIP + 1) * W; i++) this.stuck[i] = 1
    this.normals()
  }

  private build() {
    const r = this.rest, id = (i: number, j: number) => j * W + i
    const link = (a: number, b: number, k: number) => this.links.push({ a, b, k, len: Math.hypot(r[a * 3] - r[b * 3], r[a * 3 + 1] - r[b * 3 + 1], r[a * 3 + 2] - r[b * 3 + 2]) })
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
      if (i < N) link(id(i, j), id(i + 1, j), 1)
      if (j < N) link(id(i, j), id(i, j + 1), 1)
      if (i < N && j < N) { link(id(i, j), id(i + 1, j + 1), 0.7); link(id(i + 1, j), id(i, j + 1), 0.7) }
    }
    // Stiffness against bending, close up and across wider spans. `h` is the curl it was made with.
    this.normalsOf(r)
    const bend = (a: number, m: number, c: number, k: number) => {
      const h = [0, 1, 2].reduce((s, x) => s + (r[m * 3 + x] - (r[a * 3 + x] + r[c * 3 + x]) / 2) * this.n[m * 3 + x], 0)
      this.bends.push({ a, m, c, h, k })
    }
    for (const [s, k] of [[1, 0.1], [2, 0.08], [4, 0.045]] as const) for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
      if (i >= s && i + s < W) bend(id(i - s, j), id(i, j), id(i + s, j), k)
      if (j >= s && j + s < W) bend(id(i, j - s), id(i, j), id(i, j + s), k)
    }
  }

  /** Choose its place on the desk. */
  place(cx: number, cy: number, angle: number) {
    this.cx = cx; this.cy = cy; this.angle = angle
    const c = Math.cos(angle), s = Math.sin(angle), r = this.rest, h = this.home
    for (let i = 0; i < COUNT * 3; i += 3) { h[i] = cx + r[i] * c - r[i + 1] * s; h[i + 1] = cy + r[i] * s + r[i + 1] * c; h[i + 2] = r[i + 2] }
  }

  /** The desk moved under it: everything goes along, undisturbed. */
  shift(dx: number, dy: number) {
    this.cx += dx; this.cy += dy
    for (const a of [this.p, this.q, this.home]) for (let i = 0; i < a.length; i += 3) { a[i] += dx; a[i + 1] += dy }
  }

  // ---------- your hand ----------

  /** Take hold of it at a point on the desk. */
  grab(x: number, y: number) {
    let near = 0, d = Infinity
    for (let i = 0; i < COUNT; i++) { const e = Math.hypot(this.p[i * 3] - x, this.p[i * 3 + 1] - y); if (e < d) { d = e; near = i } }
    const P = this.p, o = near * 3
    this.gripAt = []; this.grip.fill(-1)
    const c = Math.cos(-this.angle), s = Math.sin(-this.angle)
    for (let i = 0; i < COUNT; i++) if (Math.hypot(this.rest[i * 3] - this.rest[o], this.rest[i * 3 + 1] - this.rest[o + 1]) < 0.11) {
      const dx = P[i * 3] - P[o], dy = P[i * 3 + 1] - P[o + 1]
      this.grip[i] = this.gripAt.length; this.gripAt.push({ i, o: [dx * c - dy * s, dx * s + dy * c, (P[i * 3 + 2] - P[o + 2]) * 0.5] }); this.stuck[i] = 0
    }
    this.from = [P[o], P[o + 1], P[o + 2]]
    this.hold = { x: P[o], y: P[o + 1], z: P[o + 2], a: this.angle, tx: 0, ty: 0 }; this.aim = { ...this.hold }
    this.ease = 0
    this.phase = 'held'; this.touch = null; this.held = this.glued
  }
  /** Where your fingers are, how the note hangs (radians), and how it's tipped by moving. */
  carry(x: number, y: number, z: number, a: number, tx: number, ty: number) { this.aim = { x, y, z, a, tx, ty } }
  /** The middle of the note, going by where it's held. */
  middle(): [number, number] {
    const g = this.gripAt[0], h = this.hold
    if (!g || !h) return [this.cx, this.cy]
    const c = Math.cos(h.a), s = Math.sin(h.a), o = this.nearest()
    return [h.x - (this.rest[o * 3] * c - this.rest[o * 3 + 1] * s), h.y - (this.rest[o * 3] * s + this.rest[o * 3 + 1] * c)]
  }
  private nearest() { return this.gripAt.reduce((b, g) => (Math.hypot(...g.o) < Math.hypot(...b.o) ? g : b)).i }
  /** Let go, so it sticks at this place. */
  drop(cx: number, cy: number, angle: number) {
    this.place(cx, cy, angle)
    this.hold = this.aim = null; this.gripAt = []; this.grip.fill(-1); this.stuck.fill(0)
    this.phase = 'landing'; this.landAt = this.time
  }
  /** Put down by an unseen hand: it falls the last little way. */
  toss() {
    this.stuck.fill(0); this.phase = 'landing'; this.landAt = this.time
    for (let i = 0; i < COUNT; i++) { const v = ((i / W) | 0) / N; this.p[i * 3 + 2] += 0.16 + 0.22 * v; this.p[i * 3 + 1] += 0.05 }
    this.q.set(this.p); this.normals()
  }
  /** A puff of air from something moving past. */
  blow(x: number, y: number, z: number) { this.wind[0] += x; this.wind[1] += y; this.wind[2] += z }

  get glued() { let n = 0; for (let i = 0; i < (STRIP + 1) * W; i++) n += this.stuck[i]; return n }
  /** How far from lying untouched, in notes. */
  off() { let m = 0; for (let i = 0; i < COUNT * 3; i++) m = Math.max(m, Math.abs(this.p[i] - this.home[i])); return m }
  speed() { let m = 0; for (let i = 0; i < COUNT * 3; i++) m = Math.max(m, Math.abs(this.v[i])); return m }
  still() { return this.phase === 'stuck' && !this.touch?.lift && !this.soft.lift && Math.hypot(...this.wind) < 0.05 && this.off() < 0.0016 && this.speed() < 0.03 }

  // ---------- time ----------

  /** Advance by real time, in fixed steps, so it behaves the same at any frame rate. */
  advance(dt: number) {
    this.owed = Math.min(this.owed + dt, 1 / 24)
    while (this.owed >= STEP) { this.step(); this.owed -= STEP }
    this.normals()
  }

  private step() {
    const { p, v, q, n, home, stuck, grip } = this, h = STEP
    this.time += h
    const held = this.phase === 'held', landing = this.phase === 'landing'
    // Hands arrive in frames but move smoothly in between.
    if (this.hold && this.aim) { const k = 1 - Math.exp(-h / 0.034), H = this.hold, A = this.aim, far = Math.hypot(A.x - H.x, A.y - H.y), m = Math.min(k, ((this.held ? 3 : 11) * h) / (far || 1)); /* while the glue holds, it holds you back */ H.x += (A.x - H.x) * m; H.y += (A.y - H.y) * m; H.z += (A.z - H.z) * k; H.a += (A.a - H.a) * k; H.tx += (A.tx - H.tx) * k; H.ty += (A.ty - H.ty) * k }
    if (held && this.hold && this.ease < 1) this.ease = Math.min(1, this.ease + h / 0.09)
    const want = this.touch, t = this.soft, gust = Math.hypot(...this.wind)
    if (want) { const k = t.lift ? 1 - Math.exp(-h / 0.13) : 1; t.x += (want.x - t.x) * k; t.y += (want.y - t.y) * k }
    t.lift += ((want?.lift ?? 0) - t.lift) * (1 - Math.exp(-h / (want && want.lift < 0 ? 0.05 : 0.2)))
    if (!want && Math.abs(t.lift) < 0.002) t.lift = 0
    const keep = Math.exp(-(held ? 5 : this.hush ? 30 : 11) * h), air = 1 - Math.exp(-(held ? 26 : 14) * h)
    const since = this.time - this.landAt
    for (let i = 0, o = 0; i < COUNT; i++, o += 3) {
      q[o] = p[o]; q[o + 1] = p[o + 1]; q[o + 2] = p[o + 2]
      if (stuck[i] || grip[i] >= 0) continue
      const row = (i / W) | 0, free = Math.max(0, (row / N - GLUE) / (1 - GLUE))
      let ax = 0, ay = 0, az = 0
      if (held) { ay = -9; az = -2.5 } // hanging from your fingers
      else {
        // Lying there, it wants its own shape back. Just put down, the glued edge grabs first and the rest follows.
        const k = landing && row <= STRIP ? 2600 : landing ? 24 + 56 * Math.min(1, since / 0.4) : this.hush ? 600 : 80
        ax = (home[o] - p[o]) * k * 1.6; ay = (home[o + 1] - p[o + 1]) * k * 1.6; az = (home[o + 2] - p[o + 2]) * k
        if (landing) az -= 5
        if (t.lift && free > 0) {
          const d2 = (p[o] - t.x) ** 2 + (p[o + 1] - t.y) ** 2, near = Math.exp(-d2 / 0.085)
          if (t.lift > 0) az += near * Math.pow(free, 1.15) * t.lift * 118
          else az += Math.exp(-d2 / 0.05) * (0.002 - p[o + 2]) * -t.lift * 1800
        }
      }
      if (gust > 0.02) {
        // Air gets under the loose edge and lifts it once, slowly, more on one side than the other.
        const e = held ? 0.3 : Math.pow(free, 1.6) * (0.75 + 0.25 * Math.sin(p[o] * 2.2 + this.seed))
        az += (this.wind[2] + gust * 0.8) * e * 5.5
      }
      let vx = (v[o] + ax * h) * keep, vy = (v[o + 1] + ay * h) * keep, vz = (v[o + 2] + az * h) * keep
      // Broadside on, paper pushes a lot of air; edge on, almost none.
      const vn = (vx * n[o] + vy * n[o + 1] + vz * n[o + 2]) * air
      vx -= vn * n[o]; vy -= vn * n[o + 1]; vz -= vn * n[o + 2]
      if (landing && row <= STRIP) { vx *= 0.94; vy *= 0.94; vz *= 0.94 }
      p[o] += vx * h; p[o + 1] += vy * h; p[o + 2] += vz * h
    }
    const decay = Math.exp(-2.6 * h); this.wind[0] *= decay; this.wind[1] *= decay; this.wind[2] *= decay

    if (held && this.hold) {
      const H = this.hold, e = this.ease * this.ease * (3 - 2 * this.ease), f = this.from
      const gx = f[0] + (H.x - f[0]) * e, gy = f[1] + (H.y - f[1]) * e, gz = f[2] + (H.z - f[2]) * e
      const c = Math.cos(H.a), s = Math.sin(H.a), tx = H.tx * e, ty = H.ty * e
      for (const g of this.gripAt) {
        const o = g.i * 3, X = g.o[0] * c - g.o[1] * s, Y = g.o[0] * s + g.o[1] * c
        p[o] = gx + X; p[o + 1] = gy + Y; p[o + 2] = gz + g.o[2] + X * tx + Y * ty
      }
    }

    this.pull.fill(0)
    this.solve(held ? 4 : 2)
    if (held) this.letGo()
    const loose = held && !this.held
    for (let i = 0, o = 0; i < COUNT; i++, o += 3) {
      if (stuck[i]) { v[o] = v[o + 1] = v[o + 2] = 0; continue }
      const floor = held && loose ? -0.7 : 0.001 // once it's off the desk, there's room to swing
      if (p[o + 2] < floor) { p[o + 2] = floor; if (!held) { p[o] = q[o] + (p[o] - q[o]) * 0.5; p[o + 1] = q[o + 1] + (p[o + 1] - q[o + 1]) * 0.5 } } // the desk
      v[o] = (p[o] - q[o]) / h; v[o + 1] = (p[o + 1] - q[o + 1]) / h; v[o + 2] = (p[o + 2] - q[o + 2]) / h
    }
    // Paper thrown down can land with a pleat, which its own stiffness would hold for ever. Left alone,
    // it gives there and relaxes into its shape: slowly at first, then surely.
    this.alone = held || want || t.lift || gust > 0.25 ? 0 : this.alone + h
    const g = Math.min(1, Math.max(0, (this.alone - 0.25) / 0.7)); this.give = g * g * (3 - 2 * g)
    if (this.give) {
      const k = 1 - Math.exp(-h * 26 * this.give), still = 1 - k
      for (let i = 0; i < COUNT; i++) if (!stuck[i]) for (let o = i * 3; o < i * 3 + 3; o++) { p[o] += (home[o] - p[o]) * k; v[o] *= still }
    }
    if (landing) {
      let all = true
      for (let i = 0; i < (STRIP + 1) * W; i++) {
        const o = i * 3
        if (stuck[i]) continue
        if (since > 0.5 || Math.hypot(p[o] - home[o], p[o + 1] - home[o + 1], p[o + 2] - home[o + 2]) < 0.006) { stuck[i] = 1; p[o] = home[o]; p[o + 1] = home[o + 1]; p[o + 2] = home[o + 2]; v[o] = v[o + 1] = v[o + 2] = 0 } else all = false
      }
      if (all) this.phase = 'stuck'
    }
    if (((this.time / h) | 0) % 3 === 0) this.normals()
  }

  private solve(times: number) {
    const { p, stuck, grip, pull, n } = this, firm = 1 - 0.96 * this.give
    for (let go = 0; go < times; go++) for (const { a, b, len, k } of this.links) {
      const A = a * 3, B = b * 3, wa = stuck[a] || grip[a] >= 0 ? 0 : 1, wb = stuck[b] || grip[b] >= 0 ? 0 : 1
      const dx = p[B] - p[A], dy = p[B + 1] - p[A + 1], dz = p[B + 2] - p[A + 2], d = Math.hypot(dx, dy, dz) || 1e-9, c = ((d - len) / d) * k * firm
      if (!go) { if (stuck[a]) pull[a] += Math.abs(d - len); if (stuck[b]) pull[b] += Math.abs(d - len) }
      const w = wa + wb
      if (!w) continue
      const x = (dx * c) / w, y = (dy * c) / w, z = (dz * c) / w
      if (wa) { p[A] += x; p[A + 1] += y; p[A + 2] += z }
      if (wb) { p[B] -= x; p[B + 1] -= y; p[B + 2] -= z }
    }
    for (const { a, m, c, h, k } of this.bends) {
      const A = a * 3, M = m * 3, C = c * 3
      // Only across the sheet: along it, bending has nothing to say.
      const X = p[M] - (p[A] + p[C]) / 2, Y = p[M + 1] - (p[A + 1] + p[C + 1]) / 2, Z = p[M + 2] - (p[A + 2] + p[C + 2]) / 2
      const e = X * n[M] + Y * n[M + 1] + Z * n[M + 2] - h, x = e * n[M], y = e * n[M + 1], z = e * n[M + 2]
      const wa = stuck[a] || grip[a] >= 0 ? 0 : 1, wm = stuck[m] || grip[m] >= 0 ? 0 : 1, wc = stuck[c] || grip[c] >= 0 ? 0 : 1
      const w = wm + (wa + wc) / 4
      if (!w) continue
      const s = (k / w) * firm
      if (wm) { p[M] -= x * s; p[M + 1] -= y * s; p[M + 2] -= z * s }
      if (wa) { p[A] += x * s * 0.5; p[A + 1] += y * s * 0.5; p[A + 2] += z * s * 0.5 }
      if (wc) { p[C] += x * s * 0.5; p[C + 1] += y * s * 0.5; p[C + 2] += z * s * 0.5 }
      const pulled = Math.abs(z) * 0.5
      if (stuck[a]) pull[a] += pulled; if (stuck[m]) pull[m] += pulled; if (stuck[c]) pull[c] += pulled
    }
  }

  /** Glue gives way where the pull is strongest, a point at a time: that's a peel. */
  private letGo() {
    let best = -1, most = 0.011
    for (let i = 0; i < (STRIP + 1) * W; i++) if (this.stuck[i] && this.pull[i] > most) {
      if (this.pull[i] > 0.05) { this.stuck[i] = 0; this.peeled++ } // nothing holds against a yank
      else { most = this.pull[i]; best = i }
    }
    if (best >= 0) { this.stuck[best] = 0; this.peeled++ }
    this.held = this.glued
  }

  normals() { this.normalsOf(this.p) }
  private normalsOf(p: Float64Array) {
    const n = this.n
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
      const l = (j * W + Math.max(0, i - 1)) * 3, r = (j * W + Math.min(N, i + 1)) * 3, u = (Math.max(0, j - 1) * W + i) * 3, d = (Math.min(N, j + 1) * W + i) * 3
      const ax = p[r] - p[l], ay = p[r + 1] - p[l + 1], az = p[r + 2] - p[l + 2], bx = p[u] - p[d], by = p[u + 1] - p[d + 1], bz = p[u + 2] - p[d + 2]
      const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, m = Math.hypot(x, y, z) || 1, o = (j * W + i) * 3
      n[o] = x / m; n[o + 1] = y / m; n[o + 2] = z / m
    }
  }
}
