import { describe, expect, it } from 'vitest'
import { addressOf } from './http'
import { pack, unpack } from './live'

describe('the change log', () => {
  it('gives back exactly what was put in', () => {
    const u = [new Uint8Array([1, 2, 3]), new Uint8Array([]), new Uint8Array(5000).fill(7)]
    expect(unpack(pack(u))).toEqual(u)
  })
  it('keeps everything before a half-written end', () => {
    const b = pack([new Uint8Array([1]), new Uint8Array([2, 2]), new Uint8Array(100).fill(3)])
    expect(unpack(b.subarray(0, b.length - 40))).toEqual([new Uint8Array([1]), new Uint8Array([2, 2])])
    expect(unpack(b.subarray(0, 7))).toEqual([new Uint8Array([1])].slice(0, 1)); expect(unpack(b.subarray(0, 2))).toEqual([])
  })
})
describe('who is calling', () => {
  it('ignores forwarded addresses unless there are proxies, then believes only theirs', () => {
    expect(addressOf('9.9.9.9', '1.1.1.1', 0)).toBe('9.9.9.9')
    expect(addressOf('10.0.0.1', 'forged, 5.5.5.5', 1)).toBe('5.5.5.5')
    expect(addressOf('10.0.0.1', 'forged, 5.5.5.5, 10.0.0.2', 2)).toBe('5.5.5.5')
    expect(addressOf('10.0.0.1', '', 1)).toBe('10.0.0.1')
  })
})
