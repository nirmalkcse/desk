export type ID = string

import type { SpaceKind } from './kinds'
export interface Space {
  id: ID
  name: string
  color: number
  /** What it's for; picks the icon. Guessed from the name until chosen. */
  kind?: SpaceKind
  order: number
  createdAt: number
  archivedAt: number | null
  /** The live room that belongs to this space, if one was opened. */
  roomId?: string | null
  /** 'team' turns on the agile toolkit (Level 3): points, priority, backlog, sprints, insights. */
  mode?: 'simple' | 'team'
  /** Synced with other members through the Desk server. */
  shared?: boolean
  /** Short name in front of card numbers, like APO in APO-12. Given by the server. */
  key?: string
  /** Things this space keeps about each card, beyond the usual. */
  fields?: Field[]
}
export type FieldType = 'text' | 'number' | 'select' | 'date' | 'person' | 'check' | 'link'
export interface Field { id: ID; name: string; type: FieldType; options?: { id: ID; name: string; color: number }[]; unit?: string }
export type FieldValue = string | number | boolean | null

export interface Column {
  id: ID
  spaceId: ID
  name: string
  order: number
  /** Cards in this column count as finished. One per space. */
  done: boolean
  /** Soft work-in-progress limit: warns, never blocks. */
  wip?: number | null
}

export interface CheckItem { id: ID; text: string; done: boolean }

export interface Card {
  id: ID
  /** null = Inbox */
  spaceId: ID | null
  columnId: ID | null
  title: string
  notes: string
  /** Local date key YYYY-MM-DD */
  due: string | null
  /** HH:MM, 24h */
  time: string | null
  labels: number[]
  checklist: CheckItem[]
  order: number
  createdAt: number
  updatedAt: number
  doneAt: number | null
  archivedAt: number | null
  /** Easter egg: created at 11:11 */
  lucky?: boolean
  points?: number | null
  /** 0 none, 1 low, 2 medium, 3 high, 4 urgent */
  priority?: number
  sprintId?: ID | null
  /** Account id of the member this card is assigned to (shared spaces). */
  assignee?: string | null
  /** The next line: what you'll do when you pick this up again, left when you stopped. */
  next?: string | null
  /** Being handed to someone, until they've said it back and it's been agreed. */
  handoff?: Handoff | null
  /** Custom fields, one key each ("f:" and the field's id), so two people filling in different ones both count. */
  [field: `f:${string}`]: FieldValue | undefined
  /** When it starts, for the timeline. */
  start?: string | null
  /** Cards that have to be finished first. */
  blockedBy?: ID[]
  goalId?: ID | null
  /** How it comes back once it's done: see repeat.ts. */
  repeat?: string | null
  files?: FileRef[]
  /** Its number in a shared space, for APO-12. Given by the server, never changes. */
  n?: number
  /** Branches, pull requests and commits about it. */
  links?: CodeLink[]
  approval?: Approval | null
  /** Who asked for it, if not whoever has it. */
  askedBy?: ID | null
}
export interface Approval { by: ID; ask: ID[]; ok: ID[]; no?: { by: ID; why: string } | null }
export interface CodeLink { id: string; kind: 'pr' | 'branch' | 'commit'; title: string; url: string; state: string; by: string; at: number }
export interface FileRef { id: ID; name: string; size: number; type: string }
/** Everything else a space can hold. `data` depends on the type. */
export interface Thing { id: ID; spaceId: ID | null; type: ThingType; name: string; order: number; createdAt: number; updatedAt: number; by?: ID | null; archivedAt?: number | null; data: Record<string, any> }
export type ThingType = 'goal' | 'view' | 'doc' | 'decision' | 'form' | 'template' | 'sheet' | 'meet' | 'rule' | 'plugin'
export interface Handoff { from: ID; to: ID; at: number; note?: string; /** What they said they'll do. */ said?: string; /** Why that wasn't quite it. */ back?: string }

export interface Sprint {
  id: ID
  spaceId: ID
  name: string
  goal: string
  start: string
  end: string
  status: 'planned' | 'active' | 'closed'
  closedAt?: number
  retro?: string
  committed?: number
  completed?: number
}

export type EventKind = 'create' | 'move' | 'done' | 'reopen' | 'archive' | 'restore' | 'rename' | 'focus' | 'assign' | 'handoff' | 'due' | 'points'

export interface LogEvent {
  id: ID
  at: number
  kind: EventKind
  cardId: ID | null
  /** Human-readable detail, e.g. column name or focus minutes */
  text: string
  /** Account id of whoever did it (shared spaces). */
  by?: string
}

export type View = 'board' | 'list' | 'table' | 'calendar' | 'timeline' | 'backlog' | 'insights' | 'overview' | 'docs'

export interface Prefs {
  theme: 'system' | 'light' | 'dark'
  sound: boolean
  /** Vibration on phones that support it. On by default. */
  haptics?: boolean
  focusMin: number
  breakMin: number
  /** Every Nth break is a long one (0 = never). Default 4. */
  longEvery?: number
  longBreakMin?: number
  /** Start the next focus block when a break ends. */
  autoNext?: boolean
  views: Record<ID, View>
}

export interface RoomRef { id: string; name: string; at: number }

export interface State {
  v: 1
  /** Rooms this person has joined, newest first. */
  rooms: RoomRef[]
  sprints: Sprint[]
  spaces: Space[]
  columns: Column[]
  cards: Card[]
  events: LogEvent[]
  prefs: Prefs
  things: Thing[]
}
