import { describe, it, expect, beforeEach } from 'vitest'
import * as S from './store'

beforeEach(() => S._reset(S.emptyState()))

describe('store', () => {
  it('creates a space with To do, Doing and Done', () => {
    const id = S.addSpace('Capstone')
    expect(S.colsOf(S.getState(), id).map(c => c.name)).toEqual(['To do', 'Doing', 'Done'])
  })
  it('adds cards to the top of the first column, and finishing moves them to Done', () => {
    const sp = S.addSpace('Case')
    const a = S.addCard({ title: 'A', spaceId: sp })
    const b = S.addCard({ title: 'B', spaceId: sp })
    const [todo, , done] = S.colsOf(S.getState(), sp)
    expect(S.cardsIn(S.getState(), todo.id).map(c => c.title)).toEqual(['B', 'A'])
    S.toggleDone(a)
    const card = S.getState().cards.find(c => c.id === a)!
    expect(card.columnId).toBe(done.id)
    expect(card.doneAt).not.toBeNull()
    S.toggleDone(a)
    expect(S.getState().cards.find(c => c.id === a)!.doneAt).toBeNull()
    expect(b).toBeTruthy()
  })
  it('moves cards between positions with stable ordering', () => {
    const sp = S.addSpace('X')
    const [todo, doing] = S.colsOf(S.getState(), sp)
    const ids = ['1', '2', '3'].map(t => S.addCard({ title: t, spaceId: sp, atEnd: true }))
    S.moveCard(ids[2], todo.id, 0)
    expect(S.cardsIn(S.getState(), todo.id).map(c => c.title)).toEqual(['3', '1', '2'])
    S.moveCard(ids[0], doing.id, 0)
    expect(S.cardsIn(S.getState(), doing.id).map(c => c.title)).toEqual(['1'])
    expect(S.getState().events.filter(e => e.kind === 'move')).toHaveLength(1) // reordering within a column is not logged
  })
  it('undoes and redoes, and merges typing into one undo step', () => {
    const id = S.addCard({ title: 'Draft' })
    S.updateCard(id, { notes: 'a' })
    S.updateCard(id, { notes: 'ab' })
    S.updateCard(id, { notes: 'abc' })
    S.undo()
    expect(S.getState().cards[0].notes).toBe('')
    S.redo()
    expect(S.getState().cards[0].notes).toBe('abc')
    S.undo(); S.undo()
    expect(S.getState().cards).toHaveLength(0)
  })
  it('archives and restores, falling back to the Inbox if the space is gone', () => {
    const sp = S.addSpace('Old')
    const id = S.addCard({ title: 'Keep me', spaceId: sp })
    S.archiveCard(id)
    S.archiveSpace(sp)
    S.restoreCard(id)
    const c = S.getState().cards[0]
    expect(c.archivedAt).toBeNull()
    expect(c.spaceId).toBeNull()
  })
  it('deleting a column moves its cards to another open column', () => {
    const sp = S.addSpace('Y')
    const extra = S.addColumn(sp, 'Review')
    expect(S.colsOf(S.getState(), sp).map(c => c.name)).toEqual(['To do', 'Doing', 'Review', 'Done'])
    S.addCard({ title: 'R', spaceId: sp, columnId: extra })
    S.deleteColumn(extra)
    const todo = S.colsOf(S.getState(), sp)[0]
    expect(S.cardsIn(S.getState(), todo.id).map(c => c.title)).toEqual(['R'])
  })
  it('finds spaces by name, prefix or word', () => {
    S.addSpace('Strategy case comp')
    S.addSpace('Capstone fintech')
    expect(S.findSpace(S.getState(), 'case')?.name).toBe('Strategy case comp')
    expect(S.findSpace(S.getState(), 'cap')?.name).toBe('Capstone fintech')
    expect(S.findSpace(S.getState(), 'zzz')).toBeUndefined()
  })
})
