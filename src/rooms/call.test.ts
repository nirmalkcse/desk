import { describe, expect, it } from 'vitest'
import { shareOptions } from './call'

describe('shareOptions', () => {
  const o = (k: 'browser' | 'window' | 'monitor') => shareOptions(k) as Record<string, unknown> & { video: { displaySurface: string } }
  it('asks the browser to open on the chosen kind', () => {
    for (const k of ['browser', 'window', 'monitor'] as const) expect(o(k).video.displaySurface).toBe(k)
  })
  it('never offers the whole screen when a tab or window was chosen', () => {
    expect(o('browser').monitorTypeSurfaces).toBe('exclude')
    expect(o('window').monitorTypeSurfaces).toBe('exclude')
    // Chrome rejects the request outright if a screen is both asked for and excluded.
    expect(o('monitor').monitorTypeSurfaces).toBe('include')
  })
  it('sends sound only from a tab', () => {
    expect([o('browser').audio, o('window').audio, o('monitor').audio]).toEqual([true, false, false])
    expect(o('monitor').systemAudio).toBe('exclude')
  })
})
