/**
 * People's photos. They're only for people signed in, and an <img> can't carry the sign-in token, so each photo
 * is fetched once with it and kept as a local object URL. The version in the address means a new photo is a new
 * fetch, and an old one is never shown again.
 */
import { useSyncExternalStore } from 'react'
import { getAuth } from './auth'
import { apiUrl } from './server'

const got = new Map<string, string | null>(), asking = new Set<string>(), subs = new Set<() => void>()
const tell = () => subs.forEach(f => f())
const keyOf = (id: string, v: string) => `${id}?${v}`

function ask(id: string, v: string) {
  const k = keyOf(id, v), a = getAuth(); if (asking.has(k) || got.has(k) || !a) return
  asking.add(k)
  void fetch(apiUrl(`api/photos/${id}?v=${encodeURIComponent(v)}`), { headers: { authorization: `Bearer ${a.token}` } })
    .then(r => (r.ok ? r.blob() : null)).then(b => { got.set(k, b ? URL.createObjectURL(b) : null) }, () => { got.set(k, null) })
    .finally(() => { asking.delete(k); tell() })
}
/** The photo's local address, or null while it loads or if there isn't one. */
export function usePhoto(id?: string, v?: string | null): string | null {
  return useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => { if (!id || !v) return null; const k = keyOf(id, v); if (!got.has(k)) ask(id, v); return got.get(k) ?? null })
}
/** After uploading, show the new photo at once without asking the server again. */
export function seedPhoto(id: string, v: string, blob: Blob) { got.set(keyOf(id, v), URL.createObjectURL(blob)); tell() }

/** The part of a photo you framed (in the photo's own pixels), as a square for your badge. */
export async function cropPhoto(img: ImageBitmap, r: { x: number; y: number; side: number }, size = 320): Promise<Blob> {
  const c = new OffscreenCanvas(size, size), g = c.getContext('2d')!
  g.imageSmoothingQuality = 'high'; g.drawImage(img, r.x, r.y, r.side, r.side, 0, 0, size, size)
  const webp = await c.convertToBlob({ type: 'image/webp', quality: 0.88 })
  return webp.type === 'image/webp' ? webp : c.convertToBlob({ type: 'image/jpeg', quality: 0.9 })
}

/** Square, 256 px, as WebP (JPEG where WebP can't be made): small enough to send, sharp enough for any avatar. */
export async function squarePhoto(file: File, size = 256): Promise<Blob> {
  const img = await createImageBitmap(file), side = Math.min(img.width, img.height), c = new OffscreenCanvas(size, size), g = c.getContext('2d')!
  g.imageSmoothingQuality = 'high'; g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size)
  const webp = await c.convertToBlob({ type: 'image/webp', quality: 0.86 })
  return webp.type === 'image/webp' ? webp : c.convertToBlob({ type: 'image/jpeg', quality: 0.88 })
}
