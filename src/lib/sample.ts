/*
 * A believable sample workspace, dated relative to today so it always looks current:
 * an MBA case competition, a fintech capstone run in sprints, a recruiting pipeline,
 * exam prep, inbox items, two weeks of finished work and focus sessions, and a few archived things.
 * Every id starts with "demo-" so it can be removed in one step.
 */
import type { Card, Column, LogEvent, Space, Sprint, State } from './types'
import { addDays, keyOf, todayKey } from './dates'

const DAY = 86400_000
export const isDemo = (id: string | null | undefined) => !!id && id.startsWith('demo-')

export function sampleData(now = new Date()) {
  const today = todayKey(now)
  const T = now.getTime()
  const at = (daysAgo: number, hour = 10, min = 0) => { const d = new Date(now); d.setDate(d.getDate() - daysAgo); d.setHours(hour, min, 0, 0); return d.getTime() }
  let n = 0
  const id = (p: string) => `demo-${p}-${(++n).toString(36)}`
  const spaces: Space[] = [], columns: Column[] = [], cards: Card[] = [], sprints: Sprint[] = [], events: LogEvent[] = []
  const ev = (kind: LogEvent['kind'], cardId: string | null, t: number, text = '') => events.push({ id: id('e'), at: t, kind, cardId, text })

  const space = (name: string, color: number, cols: string[], extra: Partial<Space> = {}, wip: Record<number, number> = {}) => {
    const s: Space = { id: id('s'), name, color, order: 100 + spaces.length, createdAt: at(20), archivedAt: null, ...extra }
    spaces.push(s)
    const cs = cols.map((c, i) => ({ id: id('c'), spaceId: s.id, name: c, order: i, done: i === cols.length - 1, wip: wip[i] ?? null }))
    columns.push(...cs)
    return { s, cs }
  }

  interface C extends Partial<Card> { title: string; col?: number; created?: number; doneDaysAgo?: number; movedDaysAgo?: number }
  const add = (sp: { s: Space; cs: Column[] } | null, list: C[]) => {
    const order: Record<string, number> = {}
    for (const c of list) {
      const col = sp ? sp.cs[c.doneDaysAgo != null ? sp.cs.length - 1 : c.col ?? 0] : null
      const created = c.created ?? at(12 + (n % 5))
      const done = c.doneDaysAgo != null ? at(c.doneDaysAgo, 15, (n * 7) % 60) : null
      const key = col?.id ?? 'inbox'
      const card: Card = {
        id: id('k'), spaceId: sp?.s.id ?? null, columnId: col?.id ?? null, title: c.title, notes: c.notes ?? '', due: c.due ?? null, time: c.time ?? null,
        labels: c.labels ?? [], checklist: (c.checklist ?? []).map(x => ({ ...x, id: id('i') })), order: (order[key] = (order[key] ?? -1) + 1),
        createdAt: created, updatedAt: done ?? T - 3600_000, doneAt: done, archivedAt: c.archivedAt ?? null, lucky: c.lucky,
        points: c.points ?? null, priority: c.priority ?? 0, sprintId: c.sprintId ?? null,
      }
      cards.push(card)
      ev('create', card.id, created, sp ? sp.cs[0].name : 'Inbox')
      if (sp && col && col.order > 0) {
        // It went through the middle columns on its way, which feeds the flow chart and cycle time.
        const start = c.movedDaysAgo != null ? at(c.movedDaysAgo, 11) : done ? done - DAY * (1 + (n % 3)) : at(2, 11)
        ev('move', card.id, Math.max(created + 3600_000, start), sp.cs[Math.min(1, sp.cs.length - 2)].name)
        if (col.order > 1 && !col.done) ev('move', card.id, Math.max(created + 7200_000, start + DAY / 2), col.name)
        if (done) { ev('move', card.id, done, col.name); ev('done', card.id, done) }
      }
      if (!sp && done) ev('done', card.id, done)
    }
  }
  const check = (...items: [string, boolean][]) => items.map(([text, done]) => ({ id: '', text, done }))

  // 1. Strategy case competition: a simple board, due this week.
  const caseComp = space('Strategy case comp', 0, ['To do', 'Research', 'Drafting', 'Done'], { mode: 'simple' })
  add(caseComp, [
    { title: 'Read the case: Lumen Bank expands to SE Asia', doneDaysAgo: 4, labels: [5] },
    { title: 'Agree the key question with the team', doneDaysAgo: 3, notes: 'Should Lumen enter Vietnam or Indonesia first, and how?' },
    { title: 'Issue tree for market entry', doneDaysAgo: 2, labels: [6] },
    { title: 'Market sizing: digital lending in Vietnam', col: 1, due: today, labels: [5], notes: 'Bottom-up: SMEs × loan uptake × avg ticket. Cross-check with top-down from central bank data.', checklist: check(['Find SME count', true], ['Estimate uptake', true], ['Average loan size', false], ['Sanity check vs top-down', false]) },
    { title: 'Competitor matrix (5 players)', col: 1, due: addDays(today, 1), labels: [5], priority: 2 },
    { title: 'Interview two fintech founders', col: 1, due: addDays(today, 2), notes: 'Maya has an intro to Kredivo. Draft 6 questions.', checklist: check(['Draft questions', true], ['Book call 1', false], ['Book call 2', false]) },
    { title: 'Financial model v2 (3 scenarios)', col: 2, due: addDays(today, 3), labels: [0], priority: 3 },
    { title: 'Executive summary slide', col: 2, due: addDays(today, 3), labels: [6] },
    { title: 'Practice pitch with a second-year', col: 0, due: addDays(today, 4), time: '18:30', labels: [2] },
    { title: 'Submit final deck to judges', col: 0, due: addDays(today, 5), time: '17:00', labels: [0], priority: 4 },
    { title: 'Appendix: risks and mitigations', col: 0 },
  ])

  // 2. Fintech capstone: team tools on, a running sprint and two finished ones.
  const cap = space('Capstone · Fintech app', 1, ['Backlog', 'In progress', 'Review', 'Done'], { mode: 'team' }, { 1: 3 })
  const s1: Sprint = { id: id('sp'), spaceId: cap.s.id, name: 'Sprint 1', goal: 'Validate the problem with 10 users', start: addDays(today, -34), end: addDays(today, -21), status: 'closed', closedAt: at(21, 17), committed: 18, completed: 16, retro: 'Went well: interviews were easy to book through the alumni network.\nTo improve: we wrote up notes too late; insights got fuzzy.\nActions: write up within 24h; one owner per interview.' }
  const s2: Sprint = { id: id('sp'), spaceId: cap.s.id, name: 'Sprint 2', goal: 'Clickable prototype of the savings flow', start: addDays(today, -20), end: addDays(today, -7), status: 'closed', closedAt: at(7, 17), committed: 21, completed: 17, retro: 'Went well: prototype tested with 6 users, 5 completed the flow.\nTo improve: scope crept with the analytics screen.\nActions: WIP limit of 3 on In progress; cut scope at mid-sprint check-in.' }
  const s3: Sprint = { id: id('sp'), spaceId: cap.s.id, name: 'Sprint 3', goal: 'Working onboarding + first savings goal', start: addDays(today, -6), end: addDays(today, 7), status: 'active', committed: 26 }
  const s4: Sprint = { id: id('sp'), spaceId: cap.s.id, name: 'Sprint 4', goal: '', start: addDays(today, 8), end: addDays(today, 21), status: 'planned' }
  sprints.push(s1, s2, s3, s4)
  add(cap, [
    { title: 'Sign-up with email and phone', sprintId: s3.id, points: 3, doneDaysAgo: 5, created: at(9) },
    { title: 'KYC document upload screen', sprintId: s3.id, points: 5, doneDaysAgo: 3, created: at(9), priority: 3 },
    { title: 'Design tokens in the component library', sprintId: s3.id, points: 2, doneDaysAgo: 2, created: at(8) },
    { title: 'Create first savings goal', sprintId: s3.id, points: 5, col: 1, movedDaysAgo: 2, priority: 3, labels: [3], checklist: check(['Goal name and amount', true], ['Target date picker', true], ['Auto-save rule', false], ['Empty state', false]) },
    { title: 'Round-up rule engine', sprintId: s3.id, points: 3, col: 1, movedDaysAgo: 1, labels: [1] },
    { title: 'Push notification for weekly progress', sprintId: s3.id, points: 2, col: 1, movedDaysAgo: 1 },
    { title: 'Onboarding copy review with Prof. Lim', sprintId: s3.id, points: 1, col: 2, due: addDays(today, 1), labels: [6] },
    { title: 'Analytics events for the funnel', sprintId: s3.id, points: 3, col: 0, priority: 2 },
    { title: 'Accessibility pass on onboarding', sprintId: s3.id, points: 2, col: 0 },
    { title: 'Interview 10 potential users', sprintId: s1.id, points: 8, doneDaysAgo: 22, created: at(33) },
    { title: 'Synthesize interview insights', sprintId: s1.id, points: 5, doneDaysAgo: 21, created: at(30) },
    { title: 'Savings flow prototype in Figma', sprintId: s2.id, points: 8, doneDaysAgo: 10, created: at(19) },
    { title: 'Usability test with 6 users', sprintId: s2.id, points: 5, doneDaysAgo: 8, created: at(18) },
    { title: 'Bank partner API sandbox access', col: 0, points: 3, priority: 2, notes: 'Waiting on the partner bank. Follow up Thursday.' },
    { title: 'Referral program experiment', col: 0, points: 5 },
    { title: 'Dark mode', col: 0, points: 2 },
    { title: 'Investor one-pager', col: 0, points: 3, labels: [2] },
  ])

  // 3. Recruiting pipeline.
  const rec = space('Recruiting · Summer internships', 6, ['Researching', 'Applied', 'Interviewing', 'Offer'])
  add(rec, [
    { title: 'McKinsey: Associate intern', col: 2, due: addDays(today, 6), time: '09:00', labels: [0], notes: 'Case interview round 1. Practice market-sizing and profitability cases.', checklist: check(['Case book: 10 cases', false], ['Mock with Priya', true], ['Fit stories x5', true]) },
    { title: 'BCG: Summer associate', col: 1, labels: [0], notes: 'Applied through the club referral. Expect to hear back in 2 weeks.' },
    { title: 'Stripe: Strategy & ops intern', col: 1, labels: [4] },
    { title: 'Grab: Product management intern', col: 2, due: addDays(today, 9), labels: [4], notes: 'Take-home product case due before the interview.' },
    { title: 'Coffee chat with Wise alumni', col: 0, due: addDays(today, 1), time: '12:30', labels: [3] },
    { title: 'Revolut: Business analyst', col: 0, due: addDays(today, 3), notes: 'Applications close Friday.' },
    { title: 'Bain: Associate consultant intern', col: 0 },
    { title: 'Local VC: Investment intern', doneDaysAgo: 6, notes: 'Offer received. Decide by end of month.', labels: [3] },
  ])

  // 4. Exam prep, with a card made at 11:11.
  const exam = space('Exam prep · Corporate finance', 3, ['To study', 'Practising', 'Confident'])
  add(exam, [
    { title: 'WACC and capital structure', doneDaysAgo: 5, labels: [3] },
    { title: 'DCF: free cash flow build', doneDaysAgo: 1 },
    { title: 'Options: Black–Scholes intuition', col: 1, due: addDays(today, 2), checklist: check(['Lecture 9 notes', true], ['Problem set 4', false], ['Past paper Q3', false]) },
    { title: 'M&A: accretion and dilution', col: 0, due: addDays(today, 4) },
    { title: 'Past paper: 2025 final, timed', col: 0, due: addDays(today, 8), priority: 3, lucky: true },
  ])

  // 5. Inbox: one overdue, some due today, some undated.
  add(null, [
    { title: 'Reply to Prof. Lim about capstone feedback', due: addDays(today, -1) },
    { title: 'Pay club dues', due: today },
    { title: 'Book a room for Thursday’s study group', due: today, time: '16:00' },
    { title: 'Call Mum', due: addDays(today, 1), time: '19:00' },
    { title: 'Read: “The Mom Test” chapters 3–4' },
    { title: 'Return library books', doneDaysAgo: 0 },
  ])

  // 6. The drawer: an archived space and two archived cards.
  const old = space('Orientation week', 7, ['To do', 'Done'], { archivedAt: at(15) })
  add(old, [{ title: 'Pick up student ID', doneDaysAgo: 18 }])
  add(caseComp, [{ title: 'Old idea: partner with a telco', col: 0, archivedAt: at(2) }])
  add(null, [{ title: 'Buy a new notebook', archivedAt: at(5) }])

  // Two weeks of focus sessions for the logbook and insights.
  for (let d = 13; d >= 0; d--) {
    if ((d + 2) % 7 === 0) continue // a rest day each week
    const sessions = 1 + ((d * 5) % 4)
    for (let i = 0; i < sessions && at(d, 9 + i * 2) < T; i++) ev('focus', null, at(d, 9 + i * 2, 25), i % 3 === 2 ? '50' : '25')
  }

  events.sort((a, b) => a.at - b.at)
  return { spaces, columns, cards, sprints, events, firstSpace: caseComp.s.id, capstone: cap.s.id, today: keyOf(now) }
}

/** Add the sample to the current workspace (keeping the person's own data). */
export function withSample(s: State, now = new Date()): State {
  const d = sampleData(now)
  const clean = withoutSample(s)
  return {
    ...clean,
    spaces: [...clean.spaces, ...d.spaces], columns: [...clean.columns, ...d.columns], cards: [...clean.cards, ...d.cards],
    sprints: [...clean.sprints, ...d.sprints], events: [...clean.events, ...d.events].sort((a, b) => a.at - b.at),
  }
}

export function withoutSample(s: State): State {
  return {
    ...s,
    spaces: s.spaces.filter(x => !isDemo(x.id)), columns: s.columns.filter(x => !isDemo(x.id)), cards: s.cards.filter(x => !isDemo(x.id)),
    sprints: s.sprints.filter(x => !isDemo(x.id)), events: s.events.filter(x => !isDemo(x.id)),
  }
}

export const hasSample = (s: State) => s.spaces.some(x => isDemo(x.id))
