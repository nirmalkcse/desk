/** Room ids, without any of the machinery behind rooms (so the rail and dock stay light). */
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export const isPrivate = (id: string) => id.startsWith('priv-')
/** The part of a private room's id the server may see: never the key after the dot. */
export const openId = (id: string) => id.split('.')[0]
export const canSeal = () => typeof crypto !== 'undefined' && !!crypto.subtle
export const newPrivateId = () => `priv-${Array.from(crypto.getRandomValues(new Uint8Array(14)), n => 'abcdefghijkmnpqrstuvwxyz23456789'[n % 32]).join('')}.${b64(crypto.getRandomValues(new Uint8Array(32)))}`
