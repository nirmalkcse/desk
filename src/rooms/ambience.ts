/** A room's ambience: which place you hear, and how loud. Yours alone, remembered on this device. */
import type { PlaceId } from './sound/places'

export type Sound = 'off' | PlaceId
export const SOUNDS: { id: Sound; name: string }[] = [
  { id: 'off', name: 'Quiet' }, { id: 'rain', name: 'Forest rain' }, { id: 'forest', name: 'Forest' },
  { id: 'waterfall', name: 'Waterfall' }, { id: 'night', name: 'Fireflies' }, { id: 'brown', name: 'Brown noise' },
]
const KEY = 'desk:ambience'
let level = (() => { try { const v = Number(localStorage.getItem(KEY) ?? 0.6); return v >= 0 && v <= 1 ? v : 0.6 } catch { return 0.6 } })()
let kind: Sound = 'off', quiet = false

/** The engine loads the first time someone wants a place (the recordings load then too, about 7 MB a place). */
let engine: Promise<typeof import('./sound/places')> | null = null
const tell = async () => {
  if (kind === 'off' && !engine) return
  const e = await (engine ??= import('./sound/places'))
  e.setDucked(quiet); e.setPlace(kind === 'off' ? null : kind, level)
}
export const getLevel = () => level
export function play(k: Sound) { kind = k; void tell() }
export function setLevel(v: number) { level = v; try { localStorage.setItem(KEY, String(v)) } catch { /* storage blocked */ } void tell() }
/** Lower the ambience while someone speaks. */
export function duck(on: boolean) { if (quiet !== on) { quiet = on; void engine?.then(e => e.setDucked(on)) } }
/** A focus block ended: something nearby answers. */
export function wellDone() { if (kind !== 'off') void engine?.then(e => e.wellDone()) }
