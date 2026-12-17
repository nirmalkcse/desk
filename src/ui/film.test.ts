import { describe, expect, it } from 'vitest'
import { bare, foldAt, lyingOn } from './film'

const steps = (w: number, h: number) => Array.from({ length: 61 }, (_, i) => foldAt(i / 60, w, h))
/** Can you still see the film's front here? (Any polygon, by counting crossings.) */
const covered = (clip: string, x: number, y: number) => {
  const p = [...clip.matchAll(/(-?[\d.]+)px (-?[\d.]+)px/g)].map(m => [Number(m[1]), Number(m[2])]); let inside = false
  p.forEach(([ax, ay], i) => { const [bx, by] = p[(i + 1) % p.length]; if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside })
  return inside
}
describe('lifting the film', () => {
  for (const [w, h] of [[1920, 1080], [1280, 800], [390, 844]]) it(`lies everywhere at first, and is gone at the end (${w}×${h})`, () => {
    const f = steps(w, h), clip = f.map(x => lyingOn(x, w, h))
    for (const [x, y] of [[1, 1], [w - 1, 1], [1, h - 1], [w - 1, h - 1], [w / 2, h / 2]]) { expect(covered(clip[0], x, y)).toBe(true); expect(covered(clip[60], x, y)).toBe(false) }
    // Even the bend itself has left the screen.
    const e = f[60]; expect(Math.max(...[[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => x * e.dx + (y - h) * e.dy)) - e.s).toBeLessThanOrEqual(-e.r + 1)
    // From the lamp's corner, bottom left, to the top right.
    const gone = (x: number, y: number) => clip.findIndex(c => !covered(c, x, y))
    expect(gone(1, h - 1)).toBeLessThan(gone(w / 2, h / 2)); expect(gone(w / 2, h / 2)).toBeLessThan(gone(w - 1, 1))
  })
  it('cuts the page into exactly two: under the film, and not', () => {
    for (const f of steps(1280, 800)) for (const [x, y] of [[3, 790], [400, 500], [640, 400], [1200, 60], [900, 780], [30, 200]]) expect(covered(bare(f, 1280, 800), x, y)).toBe(!covered(lyingOn(f, 1280, 800), x, y))
  })
  it('keeps the same number of corners throughout, so the edge can be animated', () => {
    expect(new Set(steps(1280, 800).map(f => lyingOn(f, 1280, 800).split(',').length)).size).toBe(1)
  })
  it('only ever lets go: no spot is covered twice', () => {
    const clip = steps(1440, 900).map(x => lyingOn(x, 1440, 900))
    for (let i = 0; i < 80; i++) { const x = (i * 197) % 1440, y = (i * 113) % 900, s = clip.map(c => covered(c, x, y)); expect(s.lastIndexOf(true)).toBeLessThan(s.indexOf(false)) }
  })
})
