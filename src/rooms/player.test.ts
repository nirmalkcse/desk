import { describe, expect, it } from 'vitest'
import { position, step, type Entry, type Player } from './player'

const q: Entry[] = ['a', 'b', 'c'].map(id => ({ id, url: `https://youtu.be/${id}` }))
describe('next and previous', () => {
  it('moves along the queue, and stops at its ends', () => {
    expect(step(q, { entry: q[0], place: null }, 1)).toEqual({ entry: q[1] })
    expect(step(q, { entry: q[2], place: null }, 1)).toBeNull()
    expect(step(q, { entry: q[0], place: null }, -1)).toBeNull()
  })
  it('goes through a playlist first, then on to the next thing', () => {
    expect(step(q, { entry: q[1], place: { i: 3, n: 9 } }, 1)).toEqual({ inside: true })
    expect(step(q, { entry: q[1], place: { i: 8, n: 9 } }, 1)).toEqual({ entry: q[2] })
    expect(step(q, { entry: q[1], place: { i: 0, n: 9 } }, -1)).toEqual({ entry: q[0] })
  })
  it('has nowhere to go when its song was removed', () => expect(step(q, { entry: { id: 'x', url: '' }, place: null }, 1)).toBeNull())
})

describe('position', () => {
  const p = { at: 10, stamp: 1000, length: 20 } as Player
  it('runs while playing, holds while paused, and never passes the end', () => {
    expect(position({ ...p, status: 'playing' }, 3500)).toBe(12.5)
    expect(position({ ...p, status: 'paused' }, 3500)).toBe(10)
    expect(position({ ...p, status: 'playing' }, 99_000)).toBe(20)
  })
})
