const pad = (n: number) => String(n).padStart(2, '0')

/** Local calendar date as YYYY-MM-DD (never toISOString: that is UTC). */
export const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const todayKey = (now = new Date()) => keyOf(now)

/** Parse a YYYY-MM-DD key as a local date (Date('YYYY-MM-DD') would be UTC). */
export function dateOf(key: string): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d)
}

export function addDays(key: string, n: number): string {
  const d = dateOf(key)
  d.setDate(d.getDate() + n)
  return keyOf(d)
}

export const daysBetween = (a: string, b: string) =>
  Math.round((dateOf(b).getTime() - dateOf(a).getTime()) / 86400000)

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MO = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export function formatDue(key: string, now = new Date()): string {
  const diff = daysBetween(todayKey(now), key)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Tomorrow'
  if (diff === -1) return 'Yesterday'
  const d = dateOf(key)
  if (diff > 1 && diff < 7) return WD[d.getDay()]
  const base = `${d.getDate()} ${MO[d.getMonth()]}`
  return d.getFullYear() === now.getFullYear() ? base : `${base} ${d.getFullYear()}`
}

export function formatTime(t: string): string {
  const [h, m] = t.split(':').map(Number)
  const ap = h >= 12 ? 'pm' : 'am'
  const hh = h % 12 || 12
  return m ? `${hh}:${pad(m)} ${ap}` : `${hh} ${ap}`
}

export function formatDay(key: string, now = new Date()): string {
  const diff = daysBetween(todayKey(now), key)
  if (diff === 0) return 'Today'
  if (diff === -1) return 'Yesterday'
  const d = dateOf(key)
  return `${WD[d.getDay()]} ${d.getDate()} ${MO[d.getMonth()]}`
}

export const MONTHS = MO
export const WEEKDAYS = WD
