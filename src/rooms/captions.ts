/* Your own words as captions for everyone in the call. Listens for you speaking, and sends each phrase to the speech model this server's owner runs. Nothing is sent while you're quiet or muted. */
import { apiUrl } from '../lib/server'
import { call } from './call'
import { isPrivate } from './sealed'
import { toast } from '../ui/ui'

export interface Caption { text: string; at: number }
let can: { captions: boolean; ai: boolean } | null = null; const subs = new Set<() => void>()
export const captions = {
  on: false, keep: false,
  subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f) } },
  async available() { can ??= await fetch(apiUrl('api/can')).then(r => r.json(), () => null); return !!can?.captions && typeof MediaRecorder !== 'undefined' },
  start() { if (this.on) return; this.on = true; subs.forEach(f => f()); listen() },
  stop() { if (!this.on) return; this.on = false; stop?.(); stop = null; subs.forEach(f => f()) },
}
/** Never for a private room: what's said there isn't for any server. */
export const canCaption = async (room: string) => !isPrivate(room) && captions.available()

let stop: (() => void) | null = null
function listen() {
  const ctx = new AudioContext(), an = ctx.createAnalyser(); an.fftSize = 1024; const buf = new Float32Array(an.fftSize); let src: MediaStreamAudioSourceNode | null = null, track: MediaStreamTrack | null = null, rec: MediaRecorder | null = null, spoke = 0, quiet = 0, began = 0, floor = 0.004, fails = 0
  const cut = (send: boolean) => { const r = rec; rec = null; if (!r || r.state === 'inactive') return; r.ondataavailable = e => { if (send && e.data.size) void give(e.data) }; r.stop() }
  const start = () => { if (!track) return; rec = new MediaRecorder(new MediaStream([track]), { mimeType: ['audio/webm;codecs=opus', 'audio/mp4'].find(t => MediaRecorder.isTypeSupported(t)), audioBitsPerSecond: 32_000 }); rec.start(); began = Date.now(); spoke = quiet = 0 }
  const give = async (b: Blob) => {
    const s = call.session; if (!s) return
    try { const r = await fetch(apiUrl(`api/captions?room=${s.id}&who=${s.me?.id ?? ''}&lang=${navigator.language.slice(0, 2)}`), { method: 'POST', headers: { 'content-type': b.type.split(';')[0], 'desk-pass': s.conn.key }, body: b }); if (!r.ok) throw new Error(String(r.status)); fails = 0; const { text } = await r.json() as { text: string }; if (!text || !captions.on) return
      s.field('cap', { text, at: s.conn.now() } satisfies Caption); if (captions.keep) { const n = s.conn.doc.getText('notes'); n.insert(n.length, `${n.length && !n.toString().endsWith('\n') ? '\n' : ''}${s.me?.name ?? ''}: ${text}\n`) } }
    catch { if (++fails === 3) { captions.stop(); toast('Captions stopped: the speech model isn’t answering') } }
  }
  const iv = setInterval(() => {
    if (call.state !== 'on') return captions.stop()
    const t = call.mic ? call.micTrack : null
    if (t !== track) { cut(spoke > 2); src?.disconnect(); src = null; track = t; if (t) { src = ctx.createMediaStreamSource(new MediaStream([t])); src.connect(an); start() } }
    if (!track) return
    an.getFloatTimeDomainData(buf); let sum = 0; for (const x of buf) sum += x * x; const loud = Math.sqrt(sum / buf.length); if (loud < floor * 2) floor = floor * 0.97 + Math.max(0.0015, loud) * 0.03 // gets used to the room
    if (loud > Math.max(0.008, floor * 3)) { spoke++; quiet = 0 } else quiet++
    const long = Date.now() - began; if (spoke > 2 && (quiet > 6 || long > 12_000)) { cut(true); start() } else if (spoke <= 2 && long > 4000) { cut(false); start() } // nothing said: thrown away here
  }, 100)
  stop = () => { clearInterval(iv); cut(false); src?.disconnect(); void ctx.close(); call.session?.field('cap', null) }
}
