import { describe, it, expect } from 'vitest'
import { parseQuick } from './parse'

// Thursday 17 Dec 2026, 10:00 local
const now = new Date(2026, 11, 17, 10, 0)

describe('parseQuick', () => {
  it('keeps plain text as the title', () => {
    expect(parseQuick('Draft exec summary', now)).toMatchObject({ title: 'Draft exec summary', due: null, time: null, space: null })
  })
  it('understands weekdays, times and spaces', () => {
    const p = parseQuick('Finance deck fri 5pm #case', now)
    expect(p).toMatchObject({ title: 'Finance deck', due: '2026-12-18', time: '17:00', space: 'case' })
  })
  it('treats today as the next occurrence of its own weekday', () => {
    expect(parseQuick('Standup thu', now).due).toBe('2026-12-17')
  })
  it('handles tomorrow, next week and in N days', () => {
    expect(parseQuick('Call tmr', now).due).toBe('2026-12-18')
    expect(parseQuick('Review next week', now).due).toBe('2026-12-21')
    expect(parseQuick('Submit in 2 weeks', now).due).toBe('2026-12-31')
  })
  it('handles month and day in both orders, rolling into next year', () => {
    expect(parseQuick('Exam dec 20', now).due).toBe('2026-12-20')
    expect(parseQuick('Exam 3 jan', now).due).toBe('2027-01-03')
    expect(parseQuick('Party 12 dec', now).due).toBe('2027-12-12')
  })
  it('parses 24h and am/pm times, and a time alone means today or tomorrow', () => {
    expect(parseQuick('Gym at 17:30', now)).toMatchObject({ time: '17:30', due: '2026-12-17', title: 'Gym' })
    expect(parseQuick('Coffee 9am', now)).toMatchObject({ time: '09:00', due: '2026-12-18' })
  })
  it('does not eat ordinary words or numbers', () => {
    expect(parseQuick('Read 3 chapters on monetary policy', now).title).toBe('Read 3 chapters on monetary policy')
    expect(parseQuick('Market sizing for SE Asia', now).due).toBe(null)
    expect(parseQuick('Mondays are hard', now).due).toBe(null)
  })
})
