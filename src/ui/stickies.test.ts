import { describe, expect, it } from 'vitest'
import { swing, tripTime, type Swing } from './stickies'

const run = (s: Swing, n: number, accel = 0) => { const seen: number[] = []; for (let i = 0; i < n; i++) { s = swing(s, accel, 1 / 60); seen.push(s.a) } return { s, seen } }

describe('a note hanging from your hand', () => {
  it('trails behind when you move off, the way real paper does', () => {
    expect(run({ a: 0, v: 0 }, 6, 20_000).s.a).toBeLessThan(-2)
    expect(run({ a: 0, v: 0 }, 6, -20_000).s.a).toBeGreaterThan(2)
  })
  it('swings past the middle, then hangs still', () => {
    const { s, seen } = run({ a: 20, v: 0 }, 180)
    expect(Math.min(...seen)).toBeLessThan(0)
    expect(Math.abs(s.a)).toBeLessThan(0.1)
  })
  it('never spins, however hard you shake it or however slow the frames are', () => {
    let s: Swing = { a: 0, v: 0 }
    for (let i = 0; i < 200; i++) { s = swing(s, i % 2 ? 9e5 : -9e5, 0.5); expect(Math.abs(s.a)).toBeLessThanOrEqual(16) }
    expect(Math.abs(run(s, 400).s.a)).toBeLessThan(0.1)
  })
})

describe('a note going somewhere by itself', () => {
  it('takes longer the further it goes, but never dashes or dawdles', () => {
    expect(tripTime(30)).toBeGreaterThanOrEqual(0.5); expect(tripTime(700)).toBeGreaterThan(tripTime(200)); expect(tripTime(9000)).toBe(1.15)
  })
})
