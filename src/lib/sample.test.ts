import { describe, it, expect } from 'vitest'
import { emptyState, cardsIn, colsOf } from './store'
import { withSample, withoutSample, sampleData } from './sample'
import { burndown, flow, cycleTimes, sprintStats } from './agile'

const now = new Date(2026, 11, 17, 14, 0)

describe('sample workspace', () => {
  it('is internally consistent', () => {
    const s = withSample(emptyState(), now)
    const colIds = new Set(s.columns.map(c => c.id)), spaceIds = new Set(s.spaces.map(x => x.id)), sprintIds = new Set(s.sprints.map(x => x.id))
    for (const c of s.cards) {
      if (c.spaceId) { expect(spaceIds.has(c.spaceId)).toBe(true); expect(colIds.has(c.columnId!)).toBe(true) }
      if (c.sprintId) expect(sprintIds.has(c.sprintId)).toBe(true)
      const col = s.columns.find(x => x.id === c.columnId)
      if (col) expect(!!c.doneAt).toBe(col.done)
      expect(c.createdAt).toBeLessThanOrEqual(now.getTime())
    }
    expect(s.events.every((e, i) => i === 0 || s.events[i - 1].at <= e.at)).toBe(true)
  })
  it('gives the charts real shapes', () => {
    const d = sampleData(now)
    const s = withSample(emptyState(), now)
    const sp = s.sprints.find(x => x.status === 'active')!
    const st = sprintStats(s, sp, d.today)
    expect(st.unit).toBe('points')
    expect(st.done).toBeGreaterThan(0)
    expect(st.done).toBeLessThan(st.total)
    const bd = burndown(s, sp, d.today)
    expect(bd.filter(p => p.remaining != null).length).toBe(7)
    const f = flow(s, d.capstone, 14, d.today)
    expect(f.at(-1)!.counts[colsOf(s, d.capstone)[1].id]).toBe(3)
    expect(cycleTimes(s, d.capstone, 30, d.today).length).toBeGreaterThan(3)
    expect(cardsIn(s, null).length).toBeGreaterThan(3)
  })
  it('adds to existing data and removes cleanly', () => {
    const mine = { ...emptyState(), spaces: [{ id: 'mine', name: 'Mine', color: 1, order: 0, createdAt: 1, archivedAt: null }] }
    const s = withSample(mine, now)
    expect(s.spaces.length).toBeGreaterThan(4)
    expect(withSample(s, now).spaces.length).toBe(s.spaces.length) // loading twice doesn't duplicate
    expect(withoutSample(s)).toEqual(mine)
  })
})
