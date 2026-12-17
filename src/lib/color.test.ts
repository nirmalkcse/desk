import { describe, it, expect } from 'vitest'
import { freshColor } from './store'
import type { State } from './types'
const sp = (color: number, archivedAt: number | null = null) => ({ id: 'x' + color + Math.random(), name: 'x', color, order: 0, createdAt: 0, archivedAt })
describe('freshColor', () => {
  it('never repeats a colour while an unused one is left', () => {
    const spaces = [sp(5), sp(1), sp(6), sp(3)]
    const c = freshColor({ spaces } as unknown as State)
    expect([5, 1, 6, 3]).not.toContain(c)
  })
  it('ignores archived spaces', () => {
    const spaces = [sp(0), sp(1), sp(2), sp(3), sp(4), sp(5), sp(6), sp(7, 1)]
    expect(freshColor({ spaces } as unknown as State)).toBe(7)
  })
})
