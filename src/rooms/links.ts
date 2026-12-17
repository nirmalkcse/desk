/** What a pasted music link is, and whether it can play inside Desk. */

export type Service = 'YouTube' | 'YouTube Music' | 'Spotify'
export interface Track {
  service: Service
  /** Where the link itself goes, for opening it outside. */
  url: string
  /** "song", "playlist"… */
  what: string
  /** The service's own player for it, or null if it can only be opened there. */
  embed: string | null
  /** Why it can't play here. */
  why?: string
  /** Wide like a video, or a low bar. */
  shape: 'video' | 'bar' | 'list'
}

const ID = /^[\w-]{11}$/
/** Playlists YouTube lets other sites play. Mixes (RD…), Liked (LM, LL) and Watch later (WL) belong to one account. */
const SHARED_LIST = /^(PL|OLAK5uy_|UU|FL|EC)[\w-]+$/

export function readLink(raw: string): Track | null {
  let u: URL
  try { u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`) } catch { return null }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  const host = u.hostname.toLowerCase().replace(/^(www|m)\./, ''), path = u.pathname.split('/').filter(Boolean)
  u.protocol = 'https:'

  if (host === 'youtu.be' || host === 'youtube.com' || host === 'music.youtube.com' || host === 'youtube-nocookie.com') {
    const service: Service = host === 'music.youtube.com' ? 'YouTube Music' : 'YouTube', url = u.href
    const v = host === 'youtu.be' ? path[0] : ['shorts', 'live', 'embed', 'v'].includes(path[0]) ? path[1] : u.searchParams.get('v')
    const l = u.searchParams.get('list') ?? '', list = SHARED_LIST.test(l) ? l : '', song = v && ID.test(v) ? v : ''
    const at = /^(?:(\d+)h)?(?:(\d+)m)?(\d+)?s?$/.exec(u.searchParams.get('t') ?? ''), start = at ? Number(at[1] ?? 0) * 3600 + Number(at[2] ?? 0) * 60 + Number(at[3] ?? 0) : 0
    if (!song && !list) return { service, url, what: 'page', embed: null, why: l ? 'Mixes and private playlists only play in your own account.' : 'Paste a song or playlist link to play it here.', shape: 'video' }
    // The privacy-friendly address: no tracking cookies unless someone presses play.
    const e = new URL(`https://www.youtube-nocookie.com/embed/${song || 'videoseries'}`)
    if (list) e.searchParams.set('list', list)
    if (start) e.searchParams.set('start', String(start))
    return { service, url, what: list ? 'playlist' : service === 'YouTube Music' ? 'song' : 'video', embed: e.href, shape: 'video' }
  }

  if (host === 'open.spotify.com' || host === 'spotify.link' || host === 'spotify.app.link') {
    const p = /^intl-/.test(path[0] ?? '') ? path.slice(1) : path, [kind, id] = p[0] === 'embed' ? p.slice(1) : p
    const url = u.href
    if (host === 'open.spotify.com' && /^(track|album|playlist|artist|episode|show)$/.test(kind ?? '') && /^[A-Za-z0-9]{10,40}$/.test(id ?? '')) {
      return { service: 'Spotify', url, what: kind === 'track' ? 'song' : kind, embed: `https://open.spotify.com/embed/${kind}/${id}`, shape: kind === 'track' || kind === 'episode' ? 'bar' : 'list' }
    }
    // Short links and session links are how Jams are shared; Spotify only runs those in its own app.
    const jam = host !== 'open.spotify.com' || kind === 'socialsession' || kind === 'jam'
    return { service: 'Spotify', url, what: jam ? 'Jam' : 'page', embed: null, why: jam ? 'Jams only run in the Spotify app. A song or playlist link plays right here.' : 'Paste a song, album or playlist link to play it here.', shape: 'bar' }
  }
  return null
}
