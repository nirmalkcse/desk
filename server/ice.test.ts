import crypto from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { iceServers } from './ice'

describe('iceServers', () => {
  it('uses a STUN server when nothing is configured', () => {
    expect(iceServers({})).toEqual([{ urls: ['stun:stun.cloudflare.com:3478'] }])
  })
  it('can be told to contact nobody', () => {
    expect(iceServers({ STUN_URL: 'off' })).toEqual([])
  })
  it('makes TURN passwords that expire and never include the secret', () => {
    const [, turn] = iceServers({ TURN_URL: 'turn:a:3478, turns:a:5349', TURN_SECRET: 's3cret' }, 1_000_000_000)
    expect(turn.urls).toEqual(['turn:a:3478', 'turns:a:5349'])
    expect(turn.username).toBe(`${1_000_000 + 6 * 3600}:desk`)
    expect(turn.credential).toBe(crypto.createHmac('sha1', 's3cret').update(turn.username!).digest('base64'))
    expect(JSON.stringify(turn)).not.toContain('s3cret')
  })
  it('ignores TURN without a secret', () => {
    expect(iceServers({ STUN_URL: 'off', TURN_URL: 'turn:a:3478' })).toEqual([])
  })
})
