import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { links, reactionsFor, toggleReaction } from './chat'

describe('links', () => {
  it('leaves plain text alone', () => expect(links('hi there')).toEqual([{ text: 'hi there' }]))
  it('keeps punctuation out of the link', () => {
    expect(links('see https://a.co/x. ok')).toEqual([{ text: 'see ' }, { text: 'https://a.co/x', url: 'https://a.co/x' }, { text: '. ok' }])
  })
  it('handles brackets inside and around links', () => {
    expect(links('(https://a.co/b_(c))').map(x => x.url).filter(Boolean)).toEqual(['https://a.co/b_(c)'])
    expect(links('(https://a.co/b)').map(x => x.url).filter(Boolean)).toEqual(['https://a.co/b'])
  })
  it('never makes a link out of a script', () => expect(links('javascript:alert(1)').some(x => x.url)).toBe(false))
})

describe('reactions', () => {
  it('toggles, and groups by emoji', () => {
    const m = new Y.Doc().getMap<number>('r')
    toggleReaction(m, 'm1', '👍', 'a'); toggleReaction(m, 'm1', '👍', 'b'); toggleReaction(m, 'm2', '👍', 'a')
    expect(reactionsFor(m, 'm1').map(([e, w]) => [e, [...w].sort()])).toEqual([['👍', ['a', 'b']]])
    toggleReaction(m, 'm1', '👍', 'a')
    expect(reactionsFor(m, 'm1')).toEqual([['👍', ['b']]])
  })
  it('keeps both when two people react at the same moment', () => {
    const A = new Y.Doc(), B = new Y.Doc()
    toggleReaction(A.getMap<number>('r'), 'm', '❤️', 'a'); toggleReaction(B.getMap<number>('r'), 'm', '❤️', 'b')
    Y.applyUpdate(A, Y.encodeStateAsUpdate(B)); Y.applyUpdate(B, Y.encodeStateAsUpdate(A))
    for (const d of [A, B]) expect([...reactionsFor(d.getMap<number>('r'), 'm')[0][1]].sort()).toEqual(['a', 'b'])
  })
})
