/*
 * A meeting that can finish early. People are invited to questions, not topics, and can answer before
 * anyone sits down. Whatever is settled by then doesn't need the time; if everything is, nor does the
 * meeting. Pure.
 */
import type { ID, Thing } from './types'
export interface Ask { text: string; who: ID[]; order: number }
export interface Said { text: string; /** "I'd rather talk about it." */ talk?: boolean; at: number }
export interface MeetData { at: number | null; minutes: number; qs: Record<ID, Ask>; /** "question:person" */ said: Record<string, Said>; settled: Record<ID, string>; off?: number | null }
export interface Question extends Ask { id: ID; answers: (Said & { by: ID })[]; waiting: ID[]; settled: string | null; /** Everyone asked has answered, and nobody wants to talk. */ agreed: boolean; talk: boolean }
export const meetOf = (t: Thing): MeetData => ({ at: null, minutes: 30, qs: {}, said: {}, settled: {}, ...t.data } as MeetData)
export function questions(d: MeetData): Question[] {
  return Object.entries(d.qs).sort((a, b) => a[1].order - b[1].order).map(([id, q]) => {
    const answers = Object.entries(d.said).filter(([k]) => k.startsWith(id + ':')).map(([k, v]) => ({ ...v, by: k.slice(id.length + 1) })).sort((a, b) => a.at - b.at), waiting = q.who.filter(w => !answers.some(a => a.by === w)), talk = answers.some(a => a.talk)
    return { id, ...q, answers, waiting, talk, settled: d.settled[id] ?? null, agreed: q.who.length > 0 && !waiting.length && !talk }
  })
}
export const everyone = (t: Thing) => [...new Set([t.by ?? '', ...Object.values(meetOf(t).qs).flatMap(q => q.who)])].filter(Boolean)
/** How it stands: can it be called off, or be shorter? Minutes are in fives, and never more than was planned. */
export function standing(d: MeetData) {
  const q = questions(d), left = q.filter(x => !x.settled).length, all = q.length
  return { all, left, done: all > 0 && left === 0, minutes: all && left ? Math.min(d.minutes, Math.max(5, Math.ceil((d.minutes * left) / all / 5) * 5)) : left || !all ? d.minutes : 0, ready: q.filter(x => !x.settled && x.agreed).length }
}
