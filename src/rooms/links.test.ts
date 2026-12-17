import { describe, expect, it } from 'vitest'
import { readLink } from './links'

const YT = 'dQw4w9WgXcQ'
describe('readLink', () => {
  it('knows YouTube Music from YouTube', () => {
    expect(readLink(`https://music.youtube.com/watch?v=${YT}&si=abc`)).toMatchObject({ service: 'YouTube Music', what: 'song', embed: `https://www.youtube-nocookie.com/embed/${YT}` })
    expect(readLink(`https://www.youtube.com/watch?v=${YT}`)).toMatchObject({ service: 'YouTube', what: 'video' })
  })
  it('reads every way YouTube writes a link', () => {
    for (const l of [`youtu.be/${YT}`, `https://m.youtube.com/watch?v=${YT}`, `https://youtube.com/shorts/${YT}`, `https://www.youtube.com/live/${YT}?feature=x`, `http://youtube.com/embed/${YT}`]) expect(readLink(l)?.embed).toContain(YT)
    expect(readLink(`https://youtu.be/${YT}?t=1m30s`)?.embed).toContain('start=90')
    expect(readLink(`https://youtu.be/${YT}?t=42`)?.embed).toContain('start=42')
  })
  it('plays shared playlists and albums, and skips personal mixes', () => {
    expect(readLink('https://music.youtube.com/playlist?list=OLAK5uy_kabc123')).toMatchObject({ what: 'playlist', embed: 'https://www.youtube-nocookie.com/embed/videoseries?list=OLAK5uy_kabc123' })
    // A song opened from a mix still plays as that one song.
    expect(readLink(`https://music.youtube.com/watch?v=${YT}&list=RDAMVM${YT}`)).toMatchObject({ what: 'song', embed: `https://www.youtube-nocookie.com/embed/${YT}` })
    expect(readLink('https://music.youtube.com/playlist?list=LM')).toMatchObject({ embed: null })
  })
  it('plays Spotify songs and lists, and sends Jams to Spotify', () => {
    expect(readLink('https://open.spotify.com/intl-de/track/4uLU6hMCjMI75M1A2tKUQC?si=x')).toMatchObject({ service: 'Spotify', what: 'song', shape: 'bar', embed: 'https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC' })
    expect(readLink('https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M')).toMatchObject({ what: 'playlist', shape: 'list' })
    expect(readLink('https://spotify.link/aBcDeF')).toMatchObject({ what: 'Jam', embed: null })
    expect(readLink('https://open.spotify.com/socialsession/abc')).toMatchObject({ what: 'Jam', embed: null })
  })
  it('never lets anything else through', () => {
    for (const l of ['', 'hello', 'javascript:alert(1)', 'https://evil.example/youtube.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ', 'data:text/html,x', 'https://notspotify.com/track/4uLU6hMCjMI75M1A2tKUQC']) expect(readLink(l)).toBeNull()
    expect(readLink('https://youtube.com/watch?v="><script>')?.embed).toBeNull()
    expect(readLink('https://open.spotify.com/track/../../evil')?.embed ?? null).toBeNull()
  })
})
