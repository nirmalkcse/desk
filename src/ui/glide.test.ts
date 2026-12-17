import { describe, expect, it } from 'vitest'
import { journey } from './glide'
describe('journey', () => {
  it('takes longer the further it goes, either way, but never drags on', () => {
    expect(journey(60)).toBeGreaterThan(600); expect(journey(400)).toBeGreaterThan(journey(60)); expect(journey(-400)).toBe(journey(400)); expect(journey(9000)).toBe(1500)
  })
})
