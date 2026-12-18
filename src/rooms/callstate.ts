/**
 * What the rest of Desk needs to know about a call, without loading the call itself (the room session,
 * Yjs and WebRTC stay out of the first load). The call keeps this up to date while it's running.
 */
export const callNow = { state: 'off' as string, mic: false, sharing: false }
export const canShareScreen = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia
export const loadCall = () => import('./call')
