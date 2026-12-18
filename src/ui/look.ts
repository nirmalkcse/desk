/* How you're looking at each space: filters, sorting, grouping. Yours alone, and kept on this device. */
import { useMemo, useSyncExternalStore } from 'react'
import { getAuth } from '../lib/auth'
import { matches, type Ctx, type Filter, type Look } from '../lib/query'
import { cardById } from '../lib/store'
import { membersOf } from '../lib/sync'
import type { Card, ID, State } from '../lib/types'

const KEY = 'desk:looks'
let looks: Record<ID, Look> = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') } catch { return {} } })()
const subs = new Set<() => void>(), NONE: Look = { filter: {} }
export const getLook = (id: ID) => looks[id] ?? NONE
export function setLook(id: ID, p: Partial<Look>) { looks = { ...looks, [id]: { ...getLook(id), ...p } }; try { localStorage.setItem(KEY, JSON.stringify(looks)) } catch { /* it just won't be remembered */ } subs.forEach(f => f()) }
export const setFilter = (id: ID, p: Filter) => setLook(id, { filter: { ...getLook(id).filter, ...p } })
export const useLook = (id: ID) => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => getLook(id), () => NONE)
/** Waiting on something that isn't finished. */
export const isBlocked = (s: State, c: Card) => !c.doneAt && !!c.blockedBy?.some(id => { const b = cardById(s, id); return b && !b.doneAt && !b.archivedAt })
export const ctxOf = (s: State): Ctx => ({ me: getAuth()?.user.id, blocked: c => isBlocked(s, c), nameOf: id => { const a = getAuth(); if (a?.user.id === id) return a.user.name; for (const sp of s.spaces) { const m = membersOf(sp.id).find(x => x.id === id); if (m) return m.name } return undefined } })
/** A test for whether a card is showing, in this space as you're looking at it. */
export function useShown(s: State, id: ID) { const { filter } = useLook(id); return useMemo(() => { const ctx = ctxOf(s); return (c: Card) => matches(c, filter, ctx) }, [s, filter]) }
