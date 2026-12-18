import { describe, expect, it } from 'vitest'
import { N, Sheet, W } from './sheet'
import { CURLS } from './shape'

const fresh = (c = 0) => new Sheet(CURLS[c], 0, 0, 0.02)
const run = (s: Sheet, sec: number, each?: (t: number) => void) => { for (let t = 0; t < sec; t += 1 / 60) { each?.(t); s.advance(1 / 60) } }
const at = (s: Sheet, i: number, j: number) => [...s.p.slice((j * W + i) * 3, (j * W + i) * 3 + 3)]
const top = (s: Sheet) => [...s.p.slice(0, 4 * W * 3)]
/** The worst stretch anywhere along the rows and columns. */
const stretch = (s: Sheet) => {
  let m = 0; const d = (p: Float64Array, a: number, b: number) => Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2])
  for (let j = 0; j < W; j++) for (let i = 0; i < N; i++) for (const [a, b] of [[j * W + i, j * W + i + 1], [i * W + j, (i + 1) * W + j]]) m = Math.max(m, Math.abs(d(s.p, a * 3, b * 3) / d(s.rest, a * 3, b * 3) - 1))
  return m
}

describe('a sticky note', () => {
  it('moves like something soft: one slow rise, no bounce, no jitter', () => {
    const s = fresh(), z = () => at(s, N, N)[2], path: number[] = []
    s.touch = { x: 0.42, y: -0.42, lift: 1 }; run(s, 1.2, () => path.push(z())); s.touch = null; const top = path.length; run(s, 1.6, () => path.push(z()))
    const d = path.slice(1).map((v, i) => v - path[i])
    expect(d.slice(0, top - 1).filter(v => v < -4e-4)).toEqual([]); expect(d.slice(top + 2).filter(v => v > 4e-4)).toEqual([])
    expect(Math.max(...d.slice(1).map((v, i) => Math.abs(v - d[i])))).toBeLessThan(0.0025) // speed never jumps
  })
  it('lies still when nothing touches it', () => {
    const s = fresh(); run(s, 1); expect(s.off()).toBeLessThan(0.0016); expect(s.still()).toBe(true)
  })
  it('lifts only its loose part when you hover: the glued strip does not move at all', () => {
    for (const c of [0, 1, 2]) for (const [x, y] of [[0.4, -0.4], [-0.4, -0.45], [0, -0.2], [0, 0.4]]) {
      const s = fresh(c), before = top(s); s.touch = { x, y, lift: 1 }; run(s, 1)
      expect(top(s)).toEqual(before)
    }
  })
  it('lifts most at the corner you are near', () => {
    const s = fresh(), rest = s.home; s.touch = { x: 0.42, y: -0.42, lift: 1 }; run(s, 1)
    const up = (i: number, j: number) => at(s, i, j)[2] - rest[(j * W + i) * 3 + 2]
    expect(up(N, N)).toBeGreaterThan(0.07); expect(up(N, N)).toBeLessThan(0.26)
    expect(up(N, N)).toBeGreaterThan(up(0, N) * 1.5)
    s.touch = null; run(s, 2.5); expect(s.still()).toBe(true)
  })
  it('holds on at first, then peels, when you pull it up', () => {
    const s = fresh(), start = s.glued; s.grab(0, -0.4); const log: number[] = []
    run(s, 0.6, t => { s.carry(0, -0.4 + Math.min(0.5, t * 1.5), Math.min(0.4, t * 2), 0.02, 0, 0); log.push(s.glued) })
    expect(log[2]).toBe(start); expect(s.glued).toBe(0)
    expect(new Set(log).size).toBeGreaterThan(4) // gradually, not all at once
  })
  it('stays a sheet of paper however it is carried about', () => {
    const s = fresh(2); s.grab(0.2, 0.1); let worst = 0
    run(s, 2, t => { s.carry(0.2 + Math.sin(t * 6), 0.1 + Math.sin(t * 5) * 0.5, 0.4, Math.sin(t * 5) * 0.3, Math.sin(t * 6) * 0.2, 0); if (t > 0.4) worst = Math.max(worst, stretch(s)) })
    expect([...s.p].every(Number.isFinite)).toBe(true); expect(worst).toBeLessThan(0.15)
  })
  it('recovers from being yanked across the page in one frame', () => {
    const s = fresh(); s.grab(0, 0); run(s, 1.2, () => s.carry(4, -2, 0.4, 0, 0, 0))
    expect(stretch(s)).toBeLessThan(0.08); expect(s.glued).toBe(0)
  })
  it('sticks where you put it, strip first, and comes to rest there', () => {
    const s = fresh(1); s.grab(0.1, 0); run(s, 0.7, () => s.carry(1.5, -0.7, 0.35, 0, 0, 0))
    const [mx, my] = s.middle(); expect(mx).toBeCloseTo(1.4, 1); s.drop(mx, my, 0.05)
    let caught = 0, rest = 0; for (let t = 1 / 60; t < 3 && !rest; t += 1 / 60) { s.advance(1 / 60); if (!caught && s.phase === 'stuck') caught = t; if (s.still()) rest = t }
    expect(caught).toBeGreaterThan(0); expect(caught).toBeLessThan(0.45); expect(rest).toBeGreaterThan(caught); expect(rest).toBeLessThan(2.2)
  })
  it('flutters in a breeze without coming loose', () => {
    const s = fresh(), before = top(s); s.blow(2, 0, 2.5); let most = 0; run(s, 0.4, () => { most = Math.max(most, s.off()) })
    expect(most).toBeGreaterThan(0.02); expect(most).toBeLessThan(0.35); expect(top(s)).toEqual(before); run(s, 2.5); expect(s.still()).toBe(true)
  })
})

describe('when the page moves under it', () => {
  it('goes along exactly as it is, even halfway through landing', () => {
    const a = fresh(), b = fresh(); a.toss(); b.toss(); run(a, 0.1); run(b, 0.1); b.shift(2, -1); run(a, 1.5); run(b, 1.5)
    for (let i = 0; i < a.p.length; i += 3) { expect(b.p[i]).toBeCloseTo(a.p[i] + 2, 4); expect(b.p[i + 1]).toBeCloseTo(a.p[i + 1] - 1, 4); expect(b.p[i + 2]).toBeCloseTo(a.p[i + 2], 4) }
    expect(b.phase).toBe('stuck')
  })
})

describe('however carelessly you throw it', () => {
  it('always ends up flat, whole and still', () => {
    let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, odd: string[] = []
    for (let n = 0; n < 8; n++) {
      const s = fresh(n % 3); s.grab((rnd() - 0.5) * 0.8, (rnd() - 0.6) * 0.7)
      let x = 0, y = 0; const turns = 1 + Math.floor(rnd() * 4), go = 0.03 + rnd() * 0.25
      for (let k = 0; k < turns; k++) { x += (rnd() - 0.5) * 7; y += (rnd() - 0.5) * 5; run(s, go, () => s.carry(x, y, 0.2, (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.36, (rnd() - 0.5) * 0.3)) }
      const [cx, cy] = s.middle(); s.drop(cx, cy, 0.05); run(s, 2.6)
      if (!s.still()) odd.push(`${n}: ${s.phase}, ${s.off().toFixed(3)} off, speed ${s.speed().toFixed(2)}`)
    }
    expect(odd).toEqual([])
  }, 30_000) // eight full throws of the paper simulation: a few seconds alone, longer when every test file runs at once
})
