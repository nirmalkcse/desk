/** Small things the app needs at once, kept out of the pages they belong to so those can load later. */
import { go } from './route'

/** Where to go once you're in: the page you came from. */
export const rememberBack = (route: string) => { if (!/^(signin|me|admin)$/.test(route)) try { sessionStorage.setItem('desk:back', route) } catch { /* private mode */ } }
const back = () => { try { return sessionStorage.getItem('desk:back') || 'desk' } catch { return 'desk' } }
/** Back to where you were, unless you've already gone somewhere else meanwhile. */
export const goBack = () => { if (location.hash === '#signin') go(back()) }

/** Reduce transparency: solid surfaces instead of frosted glass, everywhere (Safari and Firefox don't pass on the system setting). */
export const solid = () => { try { return localStorage.getItem('desk:solid') === '1' } catch { return false } }
export const applySolid = (on = solid()) => document.documentElement.classList.toggle('solid', on)
