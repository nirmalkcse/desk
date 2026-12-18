// Renders Desk's candidate knock sounds to WAV files for listening: npx tsx tools/tones.mts [folder]
import fs from 'node:fs'
import path from 'node:path'
import { renderKnock, TONES, wav, type Knock, type ToneId } from '../src/lib/tones'
import { impulseData, ROOM } from '../src/rooms/sound/mix'

const out = process.argv[2] ?? '.shots/tones', SR = 48000
fs.mkdirSync(out, { recursive: true })
const [il, ir] = impulseData(SR, ROOM).map(x => x.subarray(0, Math.floor(SR * 0.5)))
/** Direct convolution of the room send with the small warm room (half a second of it is plenty for a short sound). */
const room = (wet: Float32Array): [Float32Array, Float32Array] => {
  const n = wet.length, L = new Float32Array(n), R = new Float32Array(n), hits: number[] = []
  for (let i = 0; i < n; i++) if (Math.abs(wet[i]) > 1e-5) hits.push(i)
  for (const i of hits) { const w = wet[i]; for (let j = 0, m = Math.min(il.length, n - i); j < m; j++) { L[i + j] += w * il[j]; R[i + j] += w * ir[j] } }
  return [L, R]
}
for (const id of Object.keys(TONES) as ToneId[]) for (const k of ['tap', 'ring'] as Knock[]) {
  const file = path.join(out, `${id}-${k}.wav`); fs.writeFileSync(file, wav(renderKnock(id, k, SR, 7, room), SR)); console.log(file)
}
