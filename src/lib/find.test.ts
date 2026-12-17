import { describe, expect, it } from 'vitest'
import { cardById, cardsIn, cardsOf, changed, countOf, dueBetween, finishedBetween, follow, inDrawer } from './find'
import { emptyState } from './store'
import type { Card, State } from './types'

const card = (id: string, p: Partial<Card> = {}): Card => ({ id, spaceId: 'S', columnId: 'a', title: id, notes: '', due: null, time: null, labels: [], checklist: [], order: 0, createdAt: 1, updatedAt: 1, doneAt: null, archivedAt: null, ...p })
const state = (cards: Card[]): State => ({ ...emptyState(), cards })

describe('what changed', () => {
  it('finds edits, additions, removals and moves, wherever they are', () => {
    const [a, b, c, d] = 'abcd'.split('').map(x => card(x)), b2 = { ...b, title: 'new' }
    expect(changed([a, b, c], [a, b2, c])).toEqual([[b, b2]]); expect(changed([a, b], [a, b, c])).toEqual([[null, c]]); expect(changed([a, b, c], [a, c])).toEqual([[b, null]])
    expect(changed([a, b, c], [c, b, a])).toEqual([]); expect(new Set(changed([a, b, c], [d, c, b2]).map(p => p.map(x => x?.title ?? null).join()))).toEqual(new Set([',d', 'b,new', 'a,']))
  })
})

describe('the index', () => {
  it('answers exactly as a full search would, after hundreds of random changes', () => {
    let seed = 5; const r = (n: number) => { seed = (seed * 16807) % 2147483647; return seed % n }
    let s = state(Array.from({ length: 120 }, (_, i) => card('k' + i, { order: r(50), columnId: ['a', 'b', null][r(3)], spaceId: ['S', 'T', null][r(3)] }))); follow(s, null)
    for (let n = 0; n < 400; n++) {
      let cards = s.cards.slice(); const i = r(cards.length), c = cards[i], act = r(5)
      if (act === 0) cards = [...cards, card('n' + n, { order: r(50), due: `2026-12-0${1 + r(9)}` })]
      else if (act === 1) cards.splice(i, 1)
      else cards[i] = { ...c, order: r(50), columnId: ['a', 'b', null][r(3)], due: r(2) ? `2026-12-0${1 + r(9)}` : null, doneAt: r(2) ? Date.UTC(2026, 11, 1 + r(9), 12) : null, archivedAt: r(6) ? null : 5 }
      const next = state(cards); follow(next, changed(s.cards, cards)); s = next
      const fresh = state(cards.slice()) // answered by an index built from nothing
      for (const col of ['a', 'b', null]) for (const sp of ['S', 'T', null]) expect(cardsIn(s, col, sp)).toEqual(cardsIn(fresh, col, sp))
      const ids = (l: Card[]) => l.map(x => x.id).sort()
      for (const sp of ['S', 'T', null]) { expect(ids(cardsOf(s, sp))).toEqual(ids(cardsOf(fresh, sp))); expect(countOf(s, sp)).toEqual(countOf(fresh, sp)) }
      expect(ids(dueBetween(s, '2026-12-02', '2026-12-05'))).toEqual(ids(s.cards.filter(x => !x.archivedAt && x.due && x.due >= '2026-12-02' && x.due <= '2026-12-05')))
      expect(ids(finishedBetween(s, '0', '9'))).toEqual(ids(s.cards.filter(x => !x.archivedAt && x.doneAt))); expect(ids(inDrawer(s))).toEqual(ids(s.cards.filter(x => x.archivedAt)))
      expect(cardById(s, c.id)).toBe(s.cards.find(x => x.id === c.id))
    }
  })
  it('never changes a list someone is holding', () => {
    const a = card('a', { order: 1 }), b = card('b', { order: 2 }), one = state([a, b]); follow(one, null); const held = cardsIn(one, 'a')
    const b2 = { ...b, order: 0 }, two = state([a, b2]); follow(two, changed(one.cards, two.cards))
    expect(held.map(c => c.id)).toEqual(['a', 'b']); expect(cardsIn(two, 'a').map(c => c.id)).toEqual(['b', 'a'])
  })
})
