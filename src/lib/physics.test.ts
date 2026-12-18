import { describe, expect, it } from 'vitest'
import { nearest, project, projectedProgress, rubberband, rubberbandClamp, springAt, springFromBounce, SPRINGS, VelocityTracker } from './physics'

describe('springs', () => {
  it('start where they are and end where they are going', () => {
    expect(springAt(0, { from: 10, to: 200 }).value).toBeCloseTo(10)
    expect(springAt(3, { from: 10, to: 200 }).value).toBeCloseTo(200, 2)
  })
  it('never overshoot without bounce', () => {
    for (let t = 0; t < 2; t += 0.01) expect(springAt(t, { from: 0, to: 100, spring: SPRINGS.smooth }).value).toBeLessThanOrEqual(100.0001)
  })
  it('overshoot a little after a flick', () => {
    let max = 0; for (let t = 0; t < 2; t += 0.005) max = Math.max(max, springAt(t, { from: 0, to: 100, spring: SPRINGS.release }).value)
    expect(max).toBeGreaterThan(100); expect(max).toBeLessThan(115)
  })
  it('carry the speed they were given', () => {
    expect(springAt(0, { from: 0, to: 100, velocity: 900 }).velocity).toBeCloseTo(900)
  })
  it('take bounce as the damping ratio', () => {
    expect(springFromBounce(0.5, 0.2).dampingRatio).toBeCloseTo(0.8)
  })
})

describe('edges and momentum', () => {
  it('give less the further they are pulled, and never past the dimension', () => {
    const a = rubberband(50, 400), b = rubberband(500, 400), c = rubberband(1e9, 400)
    expect(a).toBeLessThan(50); expect(b - a).toBeLessThan(450); expect(c).toBeLessThan(400)
    expect(rubberband(-50, 400)).toBeCloseTo(-a)
  })
  it('follow 1:1 inside the range', () => {
    expect(rubberbandClamp(120, 0, 300)).toBe(120)
    expect(rubberbandClamp(-40, 0, 300)).toBeGreaterThan(-40)
  })
  it('project a flick the way a scroll view does', () => {
    expect(project(1000)).toBeCloseTo(499, 0)
    expect(project(1000, 0.99)).toBeCloseTo(99, 0)
  })
  it('pick the nearest stop and measure intent', () => {
    expect(nearest([0, 300, 600], 420)).toBe(300)
    expect(projectedProgress(100, 1000, 400)).toBeCloseTo(1)
  })
})

describe('velocity', () => {
  it('comes from the last 100 ms and is zero after a rest', () => {
    const v = new VelocityTracker()
    for (let i = 0; i <= 10; i++) v.add(i * 10, i * 16)
    expect(v.velocity(160)).toBeCloseTo(625, -1)
    expect(v.velocity(400)).toBe(0)
  })
})
