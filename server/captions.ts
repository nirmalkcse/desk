/*
 * Live captions, from a speech model you run yourself: whisper.cpp, faster-whisper, or anything else that
 * answers like OpenAI's transcription address. Each person's own words go from their browser, through
 * here, to that model and back. Nothing is kept, and nothing leaves your machines.
 *   DESK_CAPTIONS_URL=http://localhost:8080   DESK_CAPTIONS_MODEL=whisper-1
 */
import { no, open } from './api'
import { HttpError, log, readRaw } from './http'
import { slow } from './auth'
import { inRoom } from './live'
import { aiReady } from './ai'

const url = () => (process.env.DESK_CAPTIONS_URL ?? '').replace(/\/(v1\/?)?$/, '')
/** What this server can do, so the app only offers what works. */
open.get('can', async () => ({ captions: !!url(), ai: await aiReady() }))
open.post('captions', async a => {
  if (!url()) return no(503, 'captions-off'); const room = a.q('room'); if (!inRoom(String(a.req.headers['desk-pass'] ?? ''), room)) return no(403, 'not-in-room'); slow(`cap:${a.ip}:${a.q('who').slice(0, 60)}`, 60); slow(`cap:${room}`, 400)
  const sound = await readRaw(a.req, 2_000_000), type = String(a.req.headers['content-type'] ?? 'audio/webm').split(';')[0]; if (!/^audio\/[\w.+-]+$/.test(type)) return no(400, 'bad-sound'); if (sound.length < 800) return { text: '' }
  const f = new FormData(); f.set('file', new Blob([new Uint8Array(sound)], { type }), `words.${type.includes('mp4') ? 'mp4' : type.includes('ogg') ? 'ogg' : 'webm'}`); f.set('model', process.env.DESK_CAPTIONS_MODEL ?? 'whisper-1'); f.set('response_format', 'json'); if (/^[a-z]{2}$/.test(a.q('lang'))) f.set('language', a.q('lang'))
  try { const r = await fetch(`${url()}/v1/audio/transcriptions`, { method: 'POST', body: f, headers: process.env.DESK_CAPTIONS_KEY ? { authorization: `Bearer ${process.env.DESK_CAPTIONS_KEY}` } : {}, signal: AbortSignal.timeout(20_000) }); if (!r.ok) throw new Error(`it answered ${r.status}`); const t = String((await r.json() as { text?: string }).text ?? '').trim().slice(0, 1000)
    return { text: /^[[(].*[\])]$|^(thank you|thanks for watching)[.!]?$/i.test(t) ? '' : t } } // what these models say when they've heard nothing
  catch (e) { log('captions', (e as Error).message); throw new HttpError(502, 'captions-failed') }
})
