import { describe, expect, it } from 'vitest'
import { grouped, matches, sorted } from './query'
import { nextDay, saysRepeat } from './repeat'
import { report } from './status'
import type { Card } from './types'
const card = (id: string, p: Partial<Card> = {}): Card => ({ id, spaceId: 'S', columnId: 'a', title: id, notes: '', due: null, time: null, labels: [], checklist: [], order: 0, createdAt: 1, updatedAt: 1, doneAt: null, archivedAt: null, ...p })
const ctx = { me: 'ada', today: '2026-12-18', blocked: (c: Card) => !!c.blockedBy?.length }
describe('filters', () => {
  it('each narrows, together they narrow further, and empty ones do nothing', () => {
    const c = card('Fix login', { assignee: 'ada', labels: [2], due: '2026-12-17', priority: 4, 'f:team': 'web' })
    for (const f of [{}, { q: 'LOGIN' }, { who: ['me'] }, { who: ['none', 'ada'] }, { labels: [1, 2] }, { due: 'late' as const }, { priority: [4] }, { f: { team: ['web', null] } }, { goal: ['none'] }, { who: [], f: { team: [] } }]) expect([f, matches(c, f, ctx)]).toEqual([f, true])
    for (const f of [{ q: 'zzz' }, { who: ['none'] }, { due: 'today' as const }, { due: 'none' as const }, { state: 'done' as const }, { state: 'blocked' as const }, { f: { team: ['app'] } }, { q: 'login', labels: [5] }]) expect([f, matches(c, f, ctx)]).toEqual([f, false])
  })
  it('sorts with the empty ones last both ways, and groups in the options’ own order', () => {
    const l = [card('b', { due: '2026-12-20' }), card('n'), card('a', { due: '2026-12-19' })]; expect(sorted(l, { by: 'due', dir: 1 }).map(c => c.id)).toEqual(['a', 'b', 'n']); expect(sorted(l, { by: 'due', dir: -1 }).map(c => c.id)).toEqual(['b', 'a', 'n'])
    const g = grouped([card('1', { 'f:s': 'y' }), card('2'), card('3', { 'f:s': 'x' })], 'f:s', { who: () => '', goal: () => '', fields: [{ id: 's', name: 'Size', type: 'select', options: [{ id: 'x', name: 'Small', color: 1 }, { id: 'y', name: 'Big', color: 2 }] }] }); expect(g.map(x => x.name)).toEqual(['Small', 'Big', 'No size'])
  })
})
describe('work that comes back', () => {
  it('lands on the right day', () => {
    const t: [string, string, string, string][] = [['d1', '2026-12-18', '2026-12-18', '2026-12-19'], ['w1:1,4', '2026-12-17', '2026-12-17', '2026-12-21'], ['w2:1,4', '2026-12-17', '2026-12-17', '2026-12-28'], ['w2:1,4', '2026-12-14', '2026-12-14', '2026-12-17'], ['m1:31', '2026-01-31', '2026-01-31', '2026-02-28'], ['m1', '2026-01-31', '2026-02-01', '2026-02-28'], ['y1', '2028-02-29', '2028-03-01', '2029-02-28'], ['d1', '2026-01-01', '2026-12-18', '2026-12-18']]
    for (const [r, from, today, want] of t) expect([r, from, nextDay(r, from, today)]).toEqual([r, from, want]); expect(nextDay('nonsense', '2026-01-01', '2026-01-01')).toBeNull(); expect(saysRepeat('w2:1,4')).toBe('Every 2 weeks on Mon, Thu'); expect(saysRepeat('m1:22')).toBe('Every month on the 22nd'); expect(saysRepeat('m1:12')).toBe('Every month on the 12th')
  })
})
describe('status that writes itself', () => {
  const at = (d: string) => new Date(d + 'T12:00').getTime(), done = (i: number, d: string) => card('d' + i, { doneAt: at(d), createdAt: at('2026-10-01') })
  it('says what’s true, and shows the cards behind it', () => {
    const r = report([done(1, '2026-12-16'), card('late', { due: '2026-12-10', createdAt: at('2026-10-01') }), card('stuck', { blockedBy: ['late'], createdAt: at('2026-10-01') })], [], null, { today: '2026-12-18', blocked: ctx.blocked })
    expect(r.health).toBe('watch'); expect([r.done, r.total]).toEqual([1, 3]); expect(r.lines.map(l => l.cards)).toEqual([['d1'], ['stuck'], ['late']]); expect(r.finish).toBeNull() // too little history to guess from
  })
  it('only guesses a finish from real history, and says when it’s too late', () => {
    const hist = Array.from({ length: 12 }, (_, i) => done(i, `2026-12-${String(1 + i).padStart(2, '0')}`)), open = Array.from({ length: 30 }, (_, i) => card('o' + i, { createdAt: at('2026-10-01') }))
    const r = report([...hist, ...open], [], '2026-12-25', { today: '2026-12-18' }); expect(r.health).toBe('risk'); expect(r.finish![0] > '2026-12-25').toBe(true); expect(r.finish![0] <= r.finish![1]).toBe(true); expect(report([...hist], [], null, { today: '2026-12-18' }).health).toBe('done')
  })
})
