/*
 * Attachments, from this side. In a space of your own they stay on this device. In a shared one they go
 * to the Desk server, and only people in that space can open them. Small ones are kept here too, so
 * they open offline.
 */
import { ApiError, getAuth } from './auth'
import { kvAll, kvDel, kvGet, kvSet } from './db'
import { getState, uid } from './store'
import { apiUrl } from './server'
import type { FileRef, ID } from './types'

const KEEP = 8 * 1024 * 1024, urls = new Map<ID, Promise<string>>()
const head = () => ({ authorization: `Bearer ${getAuth()?.token ?? ''}` })
const isShared = (space: ID) => !!getState().spaces.find(x => x.id === space)?.shared
async function upload(space: ID, f: Blob, ref: FileRef) {
  const r = await fetch(apiUrl(`api/spaces/${space}/files?id=${ref.id}&name=${encodeURIComponent(ref.name)}`), { method: 'POST', headers: { ...head(), 'content-type': ref.type || 'application/octet-stream' }, body: f }).catch(() => { throw new ApiError(0, 'offline') })
  if (!r.ok && r.status !== 409) throw new ApiError(r.status, ((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? 'failed')
}
export async function addFile(space: ID, f: File): Promise<FileRef> {
  const ref: FileRef = { id: uid(), name: f.name.slice(0, 200) || 'File', size: f.size, type: f.type.slice(0, 120) }
  if (isShared(space)) await upload(space, f, ref)
  if (!isShared(space) || f.size <= KEEP) await kvSet(`file:${ref.id}`, { space, name: ref.name, type: ref.type, blob: f })
  return ref
}
/** A web address for a file that works on this page only. */
export function fileUrl(id: ID, type = ''): Promise<string> {
  let u = urls.get(id)
  if (!u) {
    urls.set(id, u = (async () => {
      const here = await (kvGet(`file:${id}`) as Promise<unknown>) as { blob: Blob } | null
      if (here?.blob) return URL.createObjectURL(here.blob)
      const r = await fetch(apiUrl(`api/files/${id}`), { headers: head() }).catch(() => { throw new ApiError(0, 'offline') }); if (!r.ok) throw new ApiError(r.status, 'not-found')
      const b = await r.blob(); if (b.size <= KEEP) void kvSet(`file:${id}`, { blob: b, type }); return URL.createObjectURL(b)
    })()); u.catch(() => urls.delete(id))
  }
  return u
}
export async function saveFile(f: FileRef) { const a = document.createElement('a'); a.href = await fileUrl(f.id, f.type); a.download = f.name; a.click() }
export function dropFile(id: ID) { void kvDel(`file:${id}`); urls.delete(id) } // the server's copy goes when its space does, so Undo still works
/** A space has just been shared: the files it already had go with it. */
export async function shareFiles(space: ID) { for (const [k, v] of await kvAll<{ space?: ID; name: string; type: string; blob: Blob }>('file:')) if (v.space === space) await upload(space, v.blob, { id: k.slice(5), name: v.name, size: v.blob.size, type: v.type }).catch(() => {}) }
export const sizeOf = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`)
