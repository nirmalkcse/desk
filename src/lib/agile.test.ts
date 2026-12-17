import { describe, it, expect, beforeEach } from 'vitest'
import * as S from './store'
import { burndown, sprintStats, flow, cycleTimes, percentile } from './agile'
import { addDays, todayKey } from './dates'

beforeEach(() => S._reset(S.emptyState()))

describe('sprints', () => {
  it('plans, starts and completes a sprint, carrying unfinished work over', () => {
    const sp = S.addSpace('App')
    S.setSpaceMode(sp, 'team')
    const s1 = S.addSprint(sp)
    const a = S.addCard({ title: 'A', spaceId: sp }); S.updateCard(a, { points: 3, sprintId: s1 })
    const b = S.addCard({ title: 'B', spaceId: sp }); S.updateCard(b, { points: 5, sprintId: s1 })
    expect(S.startSprint(s1)).toBe(true)
    expect(S.activeSprint(S.getState(), sp)?.committed).toBe(8)
    // New cards on the board join the active sprint.
    const c = S.addCard({ title: 'C', spaceId: sp })
    expect(S.getState().cards.find(x => x.id === c)!.sprintId).toBe(s1)
    S.toggleDone(a)
    const st = sprintStats(S.getState(), S.getState().sprints[0])
    expect(st).toMatchObject({ unit: 'points', total: 8, done: 3 })
    const s2 = S.addSprint(sp)
    S.completeSprint(s1, s2, 'Went well')
    const st2 = S.getState()
    expect(st2.sprints.find(x => x.id === s1)).toMatchObject({ status: 'closed', completed: 3, retro: 'Went well' })
    expect(st2.cards.find(x => x.id === b)!.sprintId).toBe(s2)
    expect(st2.cards.find(x => x.id === a)!.sprintId).toBe(s1)
  })
  it('allows only one active sprint per space', () => {
    const sp = S.addSpace('X')
    const s1 = S.addSprint(sp), s2 = S.addSprint(sp)
    expect(S.startSprint(s1)).toBe(true)
    expect(S.startSprint(s2)).toBe(false)
    expect(S.getState().sprints.find(x => x.id === s2)!.start).toBe(addDays(S.getState().sprints[0].end, 1))
  })
  it('burns down from the total, with no future values', () => {
    const sp = S.addSpace('Y')
    const s1 = S.addSprint(sp)
    const a = S.addCard({ title: 'A', spaceId: sp, sprintId: s1 })
    S.addCard({ title: 'B', spaceId: sp, sprintId: s1 })
    S.startSprint(s1)
    S.toggleDone(a)
    const bd = burndown(S.getState(), S.getState().sprints[0])
    expect(bd).toHaveLength(14)
    expect(bd[0]).toMatchObject({ ideal: 2, remaining: 1 }) // card units: 2 cards, 1 done today
    expect(bd[13].ideal).toBe(0)
    expect(bd[13].remaining).toBeNull()
  })
  it('counts cards per column over time and measures cycle time', () => {
    const sp = S.addSpace('Z')
    const [todo, doing] = S.colsOf(S.getState(), sp)
    const a = S.addCard({ title: 'A', spaceId: sp })
    S.addCard({ title: 'B', spaceId: sp })
    S.moveCard(a, doing.id, 0)
    const f = flow(S.getState(), sp, 3)
    expect(f.at(-1)!.counts[todo.id]).toBe(1)
    expect(f.at(-1)!.counts[doing.id]).toBe(1)
    expect(f[0].day).toBe(addDays(todayKey(), -2))
    S.toggleDone(a)
    expect(cycleTimes(S.getState(), sp)).toHaveLength(1)
    expect(percentile([1, 2, 3, 4, 10], 0.5)).toBe(3)
  })
})
