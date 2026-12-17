import type { State } from './types'

// IndexedDB first, localStorage as a fallback, memory if both are blocked
// (private windows and some embedded frames refuse storage).
const DB = 'desk', STORE = 'kv', KEY = 'state', LS = 'desk:state'
let dbp: Promise<IDBDatabase | null> | null = null

function open(): Promise<IDBDatabase | null> {
  if (dbp) return dbp
  dbp = new Promise(res => {
    try {
      const r = indexedDB.open(DB, 1)
      r.onupgradeneeded = () => r.result.createObjectStore(STORE)
      r.onsuccess = () => res(r.result)
      r.onerror = r.onblocked = () => res(null)
    } catch { res(null) }
  })
  return dbp
}

export async function load(): Promise<State | null> {
  const db = await open()
  if (db) {
    try {
      const v = await new Promise<unknown>((res, rej) => {
        const q = db.transaction(STORE).objectStore(STORE).get(KEY)
        q.onsuccess = () => res(q.result)
        q.onerror = () => rej(q.error)
      })
      if (v) return v as State
    } catch { /* fall through */ }
  }
  try { const s = localStorage.getItem(LS); return s ? JSON.parse(s) : null } catch { return null }
}

export async function save(state: State): Promise<boolean> {
  const db = await open()
  if (db) {
    try {
      await new Promise<void>((res, rej) => {
        const tx = db.transaction(STORE, 'readwrite')
        tx.objectStore(STORE).put(state, KEY)
        tx.oncomplete = () => res()
        tx.onerror = () => rej(tx.error)
      })
      return true
    } catch { /* fall through */ }
  }
  try { localStorage.setItem(LS, JSON.stringify(state)); return true } catch { return false }
}

/** Small binary blobs (saved copies of shared-space documents) beside the main state. */
export async function kvGet(key: string): Promise<Uint8Array | null> {
  const db = await open()
  if (!db) return null
  try {
    return await new Promise((res, rej) => {
      const q = db.transaction(STORE).objectStore(STORE).get(key)
      q.onsuccess = () => res((q.result as Uint8Array) ?? null)
      q.onerror = () => rej(q.error)
    })
  } catch { return null }
}
export async function kvSet(key: string, v: Uint8Array): Promise<void> {
  const db = await open()
  if (!db) return
  try {
    await new Promise<void>((res, rej) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put(v, key)
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error)
    })
  } catch { /* storage full or blocked: the server still has it */ }
}
