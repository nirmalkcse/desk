import { describe, expect, it } from 'vitest'
import { forgiving, oneOff } from './recent'

describe('forgiving search', () => {
  it('allows one typo', () => {
    expect(oneOff('markt', 'market')).toBe(true)
    expect(oneOff('makret', 'market')).toBe(true)
    expect(oneOff('marbet', 'market')).toBe(true)
    expect(oneOff('mrkt', 'market')).toBe(false)
  })
  it('finds words with a typo, prefixes, and still needs every word', () => {
    expect(forgiving('Market sizing: digital lending in Vietnam', 'markt sizing')).toBe(true)
    expect(forgiving('Market sizing: digital lending in Vietnam', 'vietnma')).toBe(true)
    expect(forgiving('Market sizing: digital lending in Vietnam', 'lend')).toBe(true)
    expect(forgiving('Market sizing: digital lending in Vietnam', 'markt brazil')).toBe(false)
    expect(forgiving('Plan', 'pln')).toBe(false) // short words must be exact
  })
})
