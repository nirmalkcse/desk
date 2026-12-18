/* Good starting points, so nobody faces an empty board (docs/design-plan.md, "Templates"). Each shows real-looking
   work as examples you can keep or clear at once. Plain spaces stay plain. */
import type { Field, Space, View } from './types'

export interface Example { t: string; c: number; d?: number }
export interface Preset {
  id: string; name: string; says: string; columns: string[]; mode?: Space['mode']; fields?: Omit<Field, 'id'>[]; kind?: string
  /** Where the space opens. */ view?: View
  /** Work that shows what the template is for; optional, and cleared in one go. */ examples?: Example[]
}
const pick = (name: string, ...o: string[]): Omit<Field, 'id'> => ({ name, type: 'select', options: o.map((n, i) => ({ id: `o${i}`, name: n, color: (i * 3 + 2) % 8 })) })

export const PRESETS: Preset[] = [
  { id: 'plain', name: 'Plain', says: 'To do, Doing, Done. Nothing else', columns: ['To do', 'Doing', 'Done'],
    examples: [{ t: 'Write down what “done” means for this', c: 0 }, { t: 'Ask who else should be in here', c: 0, d: 2 }, { t: 'Name the space', c: 2 }] },
  { id: 'software', name: 'Software team', says: 'Backlog to Done, points, a review column', columns: ['Backlog', 'Ready', 'Building', 'In review', 'Done'], mode: 'team',
    fields: [pick('Kind', 'Feature', 'Bug', 'Chore'), { name: 'Pull request', type: 'link' }],
    examples: [{ t: 'Search ignores accents in names', c: 0 }, { t: 'Export a board as CSV', c: 1 }, { t: 'Faster first load on slow phones', c: 2, d: 3 }, { t: 'Retry failed webhooks with backoff', c: 3 }, { t: 'Dark mode for the settings page', c: 4 }] },
  { id: 'product', name: 'Product roadmap', says: 'From idea to launched, with a timeline', columns: ['Ideas', 'Exploring', 'Planned', 'Building', 'Launched'], mode: 'team', view: 'timeline',
    fields: [pick('Area', 'Core', 'Growth', 'Platform'), { name: 'Reach', type: 'number', unit: 'people' }],
    examples: [{ t: 'Shared templates for whole teams', c: 0 }, { t: 'Offline editing on phones', c: 1, d: 14 }, { t: 'Calendar sync both ways', c: 2, d: 30 }, { t: 'Single sign-on for companies', c: 3, d: 10 }] },
  { id: 'bugs', name: 'Bug triage', says: 'New, confirmed, fixing, shipped; how bad it is', columns: ['New', 'Confirmed', 'Fixing', 'Shipped'],
    fields: [pick('Severity', 'Blocks work', 'Annoying', 'Cosmetic'), { name: 'Reported by', type: 'text' }],
    examples: [{ t: 'Invite link says expired after one day', c: 0 }, { t: 'Calendar shows yesterday after midnight', c: 1 }, { t: 'Drag handle hard to grab on tablets', c: 2, d: 2 }, { t: 'Typo on the sign-in page', c: 3 }] },
  { id: 'launch', name: 'Launch checklist', says: 'Every step to a launch date, with owners', columns: ['Before', 'This week', 'Launch day', 'After'], view: 'calendar',
    fields: [{ name: 'Owner', type: 'person' }],
    examples: [{ t: 'Freeze the copy on the pricing page', c: 0, d: 5 }, { t: 'Brief support on the three likely questions', c: 1, d: 8 }, { t: 'Send the announcement at 9 am', c: 2, d: 10 }, { t: 'Read every reply in the first hour', c: 2, d: 10 }, { t: 'Write down what we’d do differently', c: 3, d: 14 }] },
  { id: 'client', name: 'Client project', says: 'Briefed to done, and what’s with the client', columns: ['Briefed', 'In progress', 'With the client', 'Done'],
    fields: [{ name: 'Client', type: 'text' }, { name: 'Hours', type: 'number', unit: 'h' }],
    examples: [{ t: 'Kick-off notes: goals, budget, who decides', c: 0 }, { t: 'First draft of the homepage', c: 1, d: 4 }, { t: 'Logo options, round two', c: 2 }, { t: 'Signed statement of work', c: 3 }] },
  { id: 'leaders', name: 'Weekly update for leaders', says: 'Wins, risks and asks, one column each', columns: ['Wins', 'Risks', 'Asks'],
    examples: [{ t: 'Checkout errors down from 2% to 0.4%', c: 0 }, { t: 'Two engineers out next week; the API work slips', c: 1 }, { t: 'A decision on the EU data region by Friday', c: 2, d: 3 }] },
  { id: 'hiring', name: 'Hiring', says: 'Candidates, step by step', columns: ['Applied', 'First call', 'Interview', 'Offer', 'Decided'],
    fields: [{ name: 'Role', type: 'text' }, { name: 'Owner', type: 'person' }],
    examples: [{ t: 'Product designer: portfolio review', c: 0 }, { t: 'Backend engineer: first call', c: 1, d: 1 }, { t: 'Support lead: final interview', c: 2, d: 3 }] },
  { id: 'content', name: 'Content calendar', says: 'Write, edit, publish, on a calendar', columns: ['Ideas', 'Writing', 'Editing', 'Scheduled', 'Published'], view: 'calendar',
    fields: [pick('Channel', 'Blog', 'Newsletter', 'Social', 'Video'), { name: 'Link', type: 'link' }],
    examples: [{ t: 'What we learned moving off spreadsheets', c: 0 }, { t: 'December newsletter', c: 1, d: 6 }, { t: 'Customer story: the clinic in Leeds', c: 2, d: 9 }, { t: 'Year in numbers', c: 3, d: 12 }] },
]

/** What a person chose in "Make it yours", on top of a template. */
export interface Choices { columns: string[]; fields: Omit<Field, 'id'>[]; mode?: Space['mode']; examples: boolean; view?: View }
export const choicesFrom = (p: Preset): Choices => ({ columns: [...p.columns], fields: [...(p.fields ?? [])], mode: p.mode, examples: !!p.examples?.length, view: p.view })
