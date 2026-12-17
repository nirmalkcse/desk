/* Calendar files (RFC 5545), for downloading and for calendars to follow. Pure. */
export interface Dated { id: string; title: string; notes?: string; url?: string; /** YYYY-MM-DD */ day?: string; /** HH:MM, with `day`, in whatever time zone you're in */ time?: string | null; /** Or an exact moment. */ at?: number; minutes?: number; /** First day, if it runs over several. */ from?: string | null; off?: boolean }
const text = (t: string) => t.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n').replace(/[\u0000-\u0008\u000b-\u001f]/g, '')
/** Lines may be 75 bytes long, and a character can't be cut in half. */
export function fold(l: string) { const out: string[] = []; let s = '', n = 0; for (const ch of l) { const b = new TextEncoder().encode(ch).length; if (n + b > 74) { out.push(s); s = ' '; n = 1 } s += ch; n += b } out.push(s); return out.join('\r\n') }
const stamp = (t: number) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')
const after = (d: string) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10).replace(/-/g, '') }
export function ics(name: string, list: Dated[], now = Date.now()): string {
  const ev = list.filter(e => (e.at ? Number.isFinite(e.at) && Math.abs(e.at) < 8e15 : /^\d{4}-\d\d-\d\d$/.test(e.day ?? ''))).flatMap(x => {
    const e = { ...x, id: x.id.replace(/[^\w.-]/g, ''), time: /^\d\d:\d\d$/.test(x.time ?? '') ? x.time : null, from: /^\d{4}-\d\d-\d\d$/.test(x.from ?? '') ? x.from : null, minutes: Number.isFinite(x.minutes) && x.minutes! > 0 && x.minutes! < 10_000 ? x.minutes : 30 }
    const when = e.at ? [`DTSTART:${stamp(e.at)}`, `DTEND:${stamp(e.at + (e.minutes ?? 30) * 60_000)}`] : e.time ? [`DTSTART:${e.day!.replace(/-/g, '')}T${e.time.replace(':', '')}00`, 'DURATION:PT30M'] : [`DTSTART;VALUE=DATE:${(e.from && e.from < e.day! ? e.from : e.day!).replace(/-/g, '')}`, `DTEND;VALUE=DATE:${after(e.day!)}`]
    return ['BEGIN:VEVENT', `UID:${e.id}@desk`, `DTSTAMP:${stamp(now)}`, ...when, `SUMMARY:${text(e.title)}`, ...(e.notes ? [`DESCRIPTION:${text(e.notes.slice(0, 1000))}`] : []), ...(e.url ? [`URL:${e.url}`] : []), ...(e.off ? ['STATUS:CANCELLED'] : []), ...(e.at ? [] : ['TRANSP:TRANSPARENT']), 'END:VEVENT']
  })
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Desk//Desk tracker//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${text(name)}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT30M', 'X-PUBLISHED-TTL:PT30M', ...ev, 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n'
}
