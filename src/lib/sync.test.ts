import { describe, it, expect, beforeEach } from 'vitest'
import * as Y from 'yjs'
import * as S from './store'
import { commentsIn, mergeSnapshot, pushChanges, removeComment, snapshot, writeComment } from './sync'

beforeEach(() => S._reset(S.emptyState()))

/** Two documents that see each other's updates, like two devices through the server. */
function pair() {
  const a = new Y.Doc(), b = new Y.Doc()
  a.on('update', (u: Uint8Array, o: unknown) => { if (o !== 'net') Y.applyUpdate(b, u, 'net') })
  b.on('update', (u: Uint8Array, o: unknown) => { if (o !== 'net') Y.applyUpdate(a, u, 'net') })
  return [a, b]
}

describe('shared space sync', () => {
  it('seeds a space and rebuilds it on another device', () => {
    const sp = S.addSpace('Case comp')
    const c = S.addCard({ title: 'Market sizing', spaceId: sp, due: '2026-12-20' })
    S.updateCard(c, { labels: [2], checklist: [{ id: 'x', text: 'TAM', done: false }] })
    const [a, b] = pair()
    pushChanges(a, sp, S.emptyState(), S.getState(), 'alice')
    const bob = mergeSnapshot(S.emptyState(), sp, snapshot(b))
    expect(bob.spaces[0].name).toBe('Case comp')
    expect(bob.columns.map(x => x.name).sort()).toEqual(['Doing', 'Done', 'To do'])
    expect(bob.cards[0]).toMatchObject({ title: 'Market sizing', due: '2026-12-20', labels: [2], checklist: [{ text: 'TAM' }] })
    expect(bob.events.find(e => e.kind === 'create')?.by).toBe('alice')
  })

  it('merges two people editing different fields of the same card', () => {
    const sp = S.addSpace('X')
    const c = S.addCard({ title: 'Deck', spaceId: sp })
    const [a, b] = pair()
    pushChanges(a, sp, S.emptyState(), S.getState())
    const base = mergeSnapshot(S.emptyState(), sp, snapshot(b))
    // Both edit while "offline": stop delivering, then deliver both ways.
    const a2 = new Y.Doc(), b2 = new Y.Doc()
    Y.applyUpdate(a2, Y.encodeStateAsUpdate(a)); Y.applyUpdate(b2, Y.encodeStateAsUpdate(b))
    const aliceNext = { ...base, cards: base.cards.map(x => (x.id === c ? { ...x, title: 'Final deck' } : x)) }
    const bobNext = { ...base, cards: base.cards.map(x => (x.id === c ? { ...x, due: '2026-12-24' } : x)) }
    pushChanges(a2, sp, base, aliceNext)
    pushChanges(b2, sp, base, bobNext)
    Y.applyUpdate(a2, Y.encodeStateAsUpdate(b2)); Y.applyUpdate(b2, Y.encodeStateAsUpdate(a2))
    for (const d of [a2, b2]) expect(mergeSnapshot(base, sp, snapshot(d)).cards[0]).toMatchObject({ title: 'Final deck', due: '2026-12-24' })
  })

  it('removes a card from the document when it moves to a private space', () => {
    const shared = S.addSpace('Shared'), mine = S.addSpace('Mine')
    const c = S.addCard({ title: 'Personal', spaceId: shared })
    const doc = new Y.Doc()
    pushChanges(doc, shared, S.emptyState(), S.getState())
    const prev = S.getState()
    S.moveCard(c, S.colsOf(S.getState(), mine)[0].id, 0)
    pushChanges(doc, shared, prev, S.getState())
    expect(snapshot(doc).cards).toHaveLength(0)
  })

  it('undo reverts only my own change, keeping a remote edit made after it', () => {
    const sp = S.addSpace('Y')
    const a = S.addCard({ title: 'A', spaceId: sp })
    const b = S.addCard({ title: 'B', spaceId: sp })
    S.updateCard(a, { title: 'A edited by me' })
    const s = S.getState()
    S.applyRemote({ ...s, cards: s.cards.map(x => (x.id === b ? { ...x, title: 'B edited by Maya' } : x)) })
    S.undo()
    const t = (id: string) => S.getState().cards.find(x => x.id === id)!.title
    expect(t(a)).toBe('A')
    expect(t(b)).toBe('B edited by Maya')
  })

  it('keeps unchanged rows identical so the UI does not re-render them', () => {
    const sp = S.addSpace('Z')
    S.addCard({ title: 'Same', spaceId: sp })
    const doc = new Y.Doc()
    pushChanges(doc, sp, S.emptyState(), S.getState())
    const merged = mergeSnapshot(S.getState(), sp, snapshot(doc))
    expect(merged.cards).toBe(S.getState().cards)
  })
})

describe('card comments', () => {
  const al = { id: 'a', name: 'Al', color: 1 }, bo = { id: 'b', name: 'Bo', color: 2 }
  it('keeps both when two people comment while offline', () => {
    const a = new Y.Doc(), b = new Y.Doc()
    writeComment(a, 'c1', al, 'First', 1); writeComment(b, 'c1', bo, ' Second ', 2); writeComment(b, 'c2', bo, 'Elsewhere', 3)
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b)); Y.applyUpdate(b, Y.encodeStateAsUpdate(a))
    for (const d of [a, b]) expect(commentsIn(d, 'c1').map(c => [c.name, c.text])).toEqual([['Al', 'First'], ['Bo', 'Second']])
  })
  it('ignores empty comments and removes one', () => {
    const d = new Y.Doc()
    writeComment(d, 'c', al, '   '); expect(commentsIn(d, 'c')).toHaveLength(0)
    writeComment(d, 'c', al, 'x'); removeComment(d, commentsIn(d, 'c')[0].id)
    expect(commentsIn(d, 'c')).toHaveLength(0)
  })
})
