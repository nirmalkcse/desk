import { addDays, keyOf, todayKey, dateOf } from './dates'

export interface Parsed {
  title: string
  due: string | null
  time: string | null
  /** Text after # that names a space, matched by the caller. */
  space: string | null
  /** Pieces of the input that were understood, for the preview chips. */
  chips: { kind: 'date' | 'time' | 'space'; text: string }[]
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

/** Full weekday name, or a 3+ letter prefix of one (fri, thurs). */
const dayIndex = (w: string) => (w.length < 3 ? -1 : DAYS.findIndex(d => d.startsWith(w)))
const monthIndex = (w: string) => (w.length < 3 ? -1 : MONTHS.findIndex(m => m.startsWith(w)))

/** Next occurrence of a weekday; today counts. */
function nextWeekday(i: number, today: string): string {
  const cur = dateOf(today).getDay()
  return addDays(today, (i - cur + 7) % 7)
}

function monthDay(m: number, d: number, today: string): string | null {
  const t = dateOf(today)
  const dt = new Date(t.getFullYear(), m, d)
  if (dt.getMonth() !== m) return null
  if (keyOf(dt) < today) dt.setFullYear(dt.getFullYear() + 1)
  return keyOf(dt)
}

const TIME = /^(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i

function parseTime(tok: string): string | null {
  const m = tok.match(TIME)
  if (!m) return null
  let h = Number(m[1])
  const min = m[2] ? Number(m[2]) : 0
  const ap = m[3]?.toLowerCase()
  if (!ap && !m[2]) return null // a bare number is not a time
  if (min > 59 || h > 23 || (ap && (h < 1 || h > 12))) return null
  if (ap === 'pm' && h < 12) h += 12
  if (ap === 'am' && h === 12) h = 0
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

/**
 * Understands: today, tonight, tomorrow/tmr, weekdays (fri, friday),
 * "next week", "in 3 days", "20 dec", "dec 20", times (5pm, 5:30pm, 17:00),
 * and #space. Everything else stays in the title.
 */
export function parseQuick(input: string, now = new Date()): Parsed {
  const today = todayKey(now)
  const words = input.trim().split(/\s+/).filter(Boolean)
  const keep: string[] = []
  const out: Parsed = { title: '', due: null, time: null, space: null, chips: [] }
  const date = (key: string, text: string) => { out.due = key; out.chips.push({ kind: 'date', text }) }

  for (let i = 0; i < words.length; i++) {
    const raw = words[i]
    const w = raw.toLowerCase().replace(/[.,]$/, '')
    const next = words[i + 1]?.toLowerCase().replace(/[.,]$/, '')

    if (raw.startsWith('#') && raw.length > 1 && !out.space) {
      out.space = raw.slice(1).replace(/[-_]/g, ' ')
      out.chips.push({ kind: 'space', text: raw })
      continue
    }
    if (!out.due) {
      if (w === 'today' || w === 'tod') { date(today, raw); continue }
      if (w === 'tonight') { date(today, raw); if (!out.time) { out.time = '20:00' } continue }
      if (w === 'tomorrow' || w === 'tmr' || w === 'tmrw') { date(addDays(today, 1), raw); continue }
      if (w === 'next' && next === 'week') { date(nextWeekday(1, addDays(today, 1)), `${raw} ${words[i + 1]}`); i++; continue }
      if (w === 'in' && next && /^\d+$/.test(next) && /^(day|days|week|weeks)$/i.test(words[i + 2] ?? '')) {
        const n = Number(next) * (/week/i.test(words[i + 2]) ? 7 : 1)
        date(addDays(today, n), words.slice(i, i + 3).join(' ')); i += 2; continue
      }
      const di = dayIndex(w)
      if (di >= 0) { date(nextWeekday(di, today), raw); continue }
      const mi = monthIndex(w)
      if (mi >= 0 && next && /^\d{1,2}(st|nd|rd|th)?$/.test(next)) {
        const k = monthDay(mi, parseInt(next, 10), today)
        if (k) { date(k, `${raw} ${words[i + 1]}`); i++; continue }
      }
      if (/^\d{1,2}(st|nd|rd|th)?$/.test(w) && next && monthIndex(next) >= 0) {
        const k = monthDay(monthIndex(next), parseInt(w, 10), today)
        if (k) { date(k, `${raw} ${words[i + 1]}`); i++; continue }
      }
    }
    if (!out.time) {
      if (w === 'at' && next) {
        const t = parseTime(next)
        if (t) { out.time = t; out.chips.push({ kind: 'time', text: `${raw} ${words[i + 1]}` }); i++; continue }
      }
      const t = parseTime(w)
      if (t) { out.time = t; out.chips.push({ kind: 'time', text: raw }); continue }
    }
    keep.push(raw)
  }
  // A time with no date means today, or tomorrow if that time has passed.
  if (out.time && !out.due) {
    const [h, m] = out.time.split(':').map(Number)
    const passed = now.getHours() * 60 + now.getMinutes() >= h * 60 + m
    out.due = passed ? addDays(today, 1) : today
  }
  out.title = keep.join(' ')
  return out
}
