/**
 * Templates people make (docs/design-plan.md, "Templates" §4): saved from any space, kept on this device, and,
 * for an organisation's admins, shared with everyone in it.
 */
import type { Preset } from './presets'
import type { ID, State, View } from './types'
import { api } from './auth'
import { colsOf } from './store'
import { daysBetween, todayKey } from './dates'

const KEY = 'desk:templates'
export function myTemplates(): Preset[] { try { return JSON.parse(localStorage.getItem(KEY) || '[]') as Preset[] } catch { return [] } }
export function saveMine(p: Preset) { try { localStorage.setItem(KEY, JSON.stringify([p, ...myTemplates().filter(x => x.id !== p.id)].slice(0, 30))) } catch { /* private mode */ } }
export function removeMine(id: string) { try { localStorage.setItem(KEY, JSON.stringify(myTemplates().filter(x => x.id !== id))) } catch { /* private mode */ } }

/** A space as a starting point: its columns, fields, team tools, the view it opens on, and (if wanted) its cards as examples. */
export function templateFrom(s: State, id: ID, name: string, withCards: boolean): Preset {
  const sp = s.spaces.find(x => x.id === id)!, cols = colsOf(s, id), today = todayKey()
  const cards = !withCards ? [] : s.cards.filter(c => c.spaceId === id && !c.archivedAt && c.columnId).sort((a, b) => a.order - b.order).slice(0, 20)
  return {
    id: 'mine-' + Math.random().toString(36).slice(2, 10), name: name.trim() || sp.name, says: cols.map(c => c.name).join(', '),
    columns: cols.map(c => c.name), fields: (sp.fields ?? []).map(({ id: _id, ...f }) => { void _id; return f }), ...(sp.mode === 'team' ? { mode: 'team' as const } : {}),
    view: (s.prefs.views[id] as View | undefined) ?? undefined,
    examples: cards.map(c => ({ t: c.title, c: Math.max(0, cols.findIndex(x => x.id === c.columnId)), ...(c.due ? { d: daysBetween(today, c.due) } : {}) })),
  }
}

export const orgTemplates = (org: ID) => api<Preset[]>(`orgs/${org}/templates`)
export const shareTemplate = (org: ID, p: Preset) => api<Preset>(`orgs/${org}/templates`, 'POST', p)
export const unshareTemplate = (org: ID, id: string) => api(`orgs/${org}/templates/${id}`, 'DELETE')
