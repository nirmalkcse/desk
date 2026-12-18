// Desk's sounds are real recordings shipped as files: these check the files are there, lossless where promised,
// and that every sound the app asks for exists.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { azFor } from './sound'
import { LIFE } from '../rooms/sound/places'

const dir = path.join(process.cwd(), 'public', 'sound')
const sounds = JSON.parse(fs.readFileSync(path.join(dir, 'sounds.json'), 'utf8'))
const places = JSON.parse(fs.readFileSync(path.join(dir, 'places.json'), 'utf8'))

/** A FLAC file's STREAMINFO: sample rate, channels, bits per sample. */
function flacInfo(file: string) {
  const b = fs.readFileSync(file)
  expect(b.subarray(0, 4).toString('latin1')).toBe('fLaC')
  const s = 8 // after the marker and the first block's 4-byte header
  const sr = (b[s + 10] << 12) | (b[s + 11] << 4) | (b[s + 12] >> 4)
  const ch = ((b[s + 12] >> 1) & 7) + 1
  const bits = (((b[s + 12] & 1) << 4) | (b[s + 13] >> 4)) + 1
  return { sr, ch, bits }
}

describe('interface sounds and knocks', () => {
  it('has every sound the app plays', () => {
    const wanted = ['tap', 'success', 'success-crystal', 'success-porcelain', 'drop', 'stick', 'peel', 'pen', 'heavy', 'warn', 'lamp-on', 'lamp-off', 'chime', 'chime-bell', 'chime-porcelain',
      'knock-drop', 'knock-porcelain', 'knock-brass', 'knock-door', 'chime-clock', 'timer-detent', 'timer-start', 'timer-pause', 'timer-reset', 'countdown']
    for (const c of wanted) expect(sounds.cues[c], c).toBeTruthy()
  })
  it('gives frequent sounds several takes, so a press never repeats the last one', () => {
    expect(sounds.cues.tap.takes.length).toBeGreaterThanOrEqual(6)
    for (const c of ['success', 'drop', 'stick', 'pen', 'knock-drop', 'knock-door']) expect(sounds.cues[c].takes.length, c).toBeGreaterThanOrEqual(4)
  })
  it('keeps every take inside its file', () => {
    for (const [name, c] of Object.entries<{ group: string; takes: [number, number][] }>(sounds.cues)) {
      const total = sounds.groups[c.group].seconds
      for (const [at, dur] of c.takes) { expect(at, name).toBeGreaterThanOrEqual(0); expect(dur, name).toBeGreaterThan(0.02); expect(at + dur, name).toBeLessThanOrEqual(total + 1e-3) }
    }
  })
  it('ships them lossless: 48 kHz, 24-bit FLAC, a mono direct stem and a stereo room', () => {
    for (const g of Object.values<{ dry: string; room: string }>(sounds.groups)) {
      expect(flacInfo(path.join(dir, g.dry))).toEqual({ sr: 48000, ch: 1, bits: 24 })
      expect(flacInfo(path.join(dir, g.room))).toEqual({ sr: 48000, ch: 2, bits: 24 })
    }
  })
  it('has the measured head for each direction', () => {
    const h = sounds.hrir, size = fs.statSync(path.join(dir, h.file)).size
    expect(size).toBe(h.az.length * 2 * h.taps * 4)
    expect(h.az[0]).toBeLessThan(0); expect(h.az[h.az.length - 1]).toBeGreaterThan(0)
  })
  it('says what the sounds are made of, and that they are not Apache-2.0', () => {
    const n = fs.readFileSync(path.join(dir, 'NOTICE.md'), 'utf8')
    expect(n).toMatch(/not\*\* covered by Desk's Apache-2.0/); expect(n).toMatch(/Sonniss/); expect(n).toMatch(/SADIE II/); expect(n).toMatch(/Salamander/)
  })
})

describe('the timer', () => {
  it('has a whole last minute to count down, so it can be joined at any point', () => {
    const [, dur] = sounds.cues.countdown.takes[0]
    expect(dur).toBeGreaterThan(59.5); expect(dur).toBeLessThan(61)
  })
})

describe('where a sound comes from', () => {
  it('is ahead at the centre of the screen, left on the left, right on the right, never far', () => {
    expect(azFor(500, 1000)).toBe(0)
    expect(azFor(0, 1000)).toBe(-22); expect(azFor(1000, 1000)).toBe(22)
    expect(azFor(250, 1000)).toBeLessThan(0); expect(azFor(750, 1000)).toBeGreaterThan(0)
    expect(azFor(-50, 1000)).toBe(-22); expect(azFor(5000, 1000)).toBe(22)
    let last = -99; for (let x = 0; x <= 1000; x += 50) { const a = azFor(x, 1000); expect(a).toBeGreaterThanOrEqual(last); last = a }
  })
})

describe('places', () => {
  it('has two real beds and its moments for every place', () => {
    for (const id of Object.keys(LIFE) as (keyof typeof LIFE)[]) {
      const p = places.places[id]
      expect(p.beds.length, id).toBe(2)
      for (const b of p.beds) expect(fs.existsSync(path.join(dir, 'places', b.file)), b.file).toBe(true)
      expect(fs.existsSync(path.join(dir, 'places', p.moments.file))).toBe(true)
      expect(flacInfo(path.join(dir, 'places', p.moments.file)).bits).toBe(24)
      for (const k of [...Object.keys(LIFE[id].every), LIFE[id].answer]) expect(p.moments.spots.some((s: { kind: string }) => s.kind === k), `${id}: ${k}`).toBe(true)
    }
  })
})
