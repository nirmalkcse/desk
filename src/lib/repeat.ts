/*
 * Work that comes back. Written small: "d3" every three days, "w2:1,4" every second week on Monday
 * and Thursday, "m1:15" on the 15th of every month ("m1:31" is the last day), "y1" yearly. Pure.
 */
import { addDays, dateOf, keyOf, WEEKDAYS } from './dates'

export const CHOICES: [string, string][] = [['d1', 'Every day'], ['w1:1,2,3,4,5', 'Every weekday'], ['w1', 'Every week'], ['w2', 'Every two weeks'], ['m1', 'Every month'], ['m3', 'Every quarter'], ['y1', 'Every year']]
const read = (r: string) => { const m = /^([dwmy])(\d{1,3})(?::([\d,]+))?$/.exec(r); return m ? { unit: m[1], n: Math.max(1, Number(m[2])), on: m[3]?.split(',').map(Number) } : null }
export function saysRepeat(r: string | null | undefined): string {
  const known = CHOICES.find(([k]) => k === r)?.[1]; if (known) return known
  const x = r ? read(r) : null; if (!x) return 'Doesn’t repeat'
  const unit = { d: 'day', w: 'week', m: 'month', y: 'year' }[x.unit]!, every = x.n === 1 ? `Every ${unit}` : `Every ${x.n} ${unit}s`
  return x.on && x.unit === 'w' ? `${every} on ${x.on.map(d => WEEKDAYS[d % 7]).join(', ')}` : x.on && x.unit === 'm' ? `${every} on ${x.on[0] >= 31 ? 'the last day' : `the ${x.on[0]}${['th', 'st', 'nd', 'rd'][x.on[0] % 10 > 3 || ~~(x.on[0] / 10) === 1 ? 0 : x.on[0] % 10]}`}` : every
}
/** The next day it's due after `from`, and never in the past: missed ones don't pile up. */
export function nextDay(r: string, from: string, today: string): string | null {
  const x = read(r); if (!x) return null
  const month = (k: string, n: number, day: number) => { const d = dateOf(k), y = new Date(d.getFullYear(), d.getMonth() + n, 1), last = new Date(y.getFullYear(), y.getMonth() + 1, 0).getDate(); y.setDate(Math.min(day, last)); return keyOf(y) }
  const step = (k: string): string => {
    if (x.unit === 'd') return addDays(k, x.n)
    if (x.unit === 'w') { if (!x.on?.length) return addDays(k, 7 * x.n); for (let i = 1; i <= 7; i++) { const d = addDays(k, i), wd = dateOf(d).getDay(); if (x.on.includes(wd)) { const monday = (dateOf(k).getDay() + 6) % 7, crossed = monday + i >= 7; return crossed ? addDays(d, 7 * (x.n - 1)) : d } } }
    return month(k, x.unit === 'y' ? 12 * x.n : x.n, x.on?.[0] ?? dateOf(from).getDate())
  }
  let k = step(from); for (let i = 0; k < today && i < 2000; i++) k = step(k)
  return k
}
