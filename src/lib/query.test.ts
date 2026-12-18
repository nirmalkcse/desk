import { describe, expect, it } from 'vitest'
import { matches, typed } from './query'

const card = (p: object) => ({ id: 'c', title: 'Fix the login page', notes: '', labels: [], priority: 0, due: null, doneAt: null, assignee: null, ...p }) as never
const ctx = { me: 'u1', today: '2026-12-18', blocked: () => false, nameOf: (id: string) => ({ u1: 'Rae Ramos', u2: 'Ana Silva' } as Record<string, string>)[id] }

describe('typed filters in the find field', () => {
  it('reads the words that filter, and leaves the rest as text', () => {
    expect(typed('urgent login @ana today')).toEqual({ text: 'login', priority: 4, due: 'today', who: ['ana'] })
    expect(typed('done this week')).toEqual({ text: '', state: 'done', due: 'week', who: [] })
    expect(typed('"done" list')).toEqual({ text: 'done list', who: [] })
  })
  it('filters cards by them', () => {
    expect(matches(card({ priority: 4 }), { q: 'urgent login' }, ctx)).toBe(true)
    expect(matches(card({ priority: 3 }), { q: 'urgent' }, ctx)).toBe(false)
    expect(matches(card({ assignee: 'u2' }), { q: '@ana' }, ctx)).toBe(true)
    expect(matches(card({ assignee: 'u2' }), { q: '@me' }, ctx)).toBe(false)
    expect(matches(card({ due: '2026-12-17' }), { q: 'overdue' }, ctx)).toBe(true)
    expect(matches(card({ due: '2026-12-20' }), { q: 'this week' }, ctx)).toBe(true)
    expect(matches(card({ doneAt: 1 }), { q: 'open' }, ctx)).toBe(false)
    expect(matches(card({}), { q: 'login page' }, ctx)).toBe(true)
  })
})
