import { describe, expect, it } from 'vitest'
import { offsets, rowAt } from './Windowed'
describe('which rows to draw', () => {
  it('finds the row at any height, with measured and guessed sizes mixed', () => {
    const at = offsets(['a', 'b', 'c', 'd'], new Map([['b', 100]]), 40, 10) // a 0-50, b 50-160, c 160-210, d 210-260
    expect([...at]).toEqual([0, 50, 160, 210, 260])
    expect([0, 49, 50, 159, 160, 259, 9999].map(y => rowAt(at, y))).toEqual([0, 0, 1, 1, 2, 3, 3])
  })
})
