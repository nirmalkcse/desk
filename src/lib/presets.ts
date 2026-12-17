/* Good starting points, so nobody faces an empty board. Plain spaces stay plain. */
import type { Field, Space } from './types'
export interface Preset { id: string; name: string; says: string; columns: string[]; mode?: Space['mode']; fields?: Omit<Field, 'id'>[]; kind?: string }
const pick = (name: string, ...o: string[]): Omit<Field, 'id'> => ({ name, type: 'select', options: o.map((n, i) => ({ id: `o${i}`, name: n, color: (i * 3 + 2) % 8 })) })
export const PRESETS: Preset[] = [
  { id: 'plain', name: 'Plain', says: 'To do, Doing, Done', columns: ['To do', 'Doing', 'Done'] },
  { id: 'software', name: 'Software team', says: 'Sprints, points and reviews', columns: ['Backlog', 'Ready', 'Building', 'In review', 'Done'], mode: 'team', fields: [pick('Kind', 'Feature', 'Bug', 'Chore'), { name: 'Pull request', type: 'link' }] },
  { id: 'product', name: 'Product roadmap', says: 'From idea to launched', columns: ['Ideas', 'Exploring', 'Planned', 'Building', 'Launched'], mode: 'team', fields: [pick('Area', 'Core', 'Growth', 'Platform'), { name: 'Reach', type: 'number', unit: 'people' }] },
  { id: 'client', name: 'Client work', says: 'Projects for other people', columns: ['Briefed', 'In progress', 'With the client', 'Done'], fields: [{ name: 'Client', type: 'text' }, { name: 'Hours', type: 'number', unit: 'h' }] },
  { id: 'content', name: 'Content calendar', says: 'Write, edit, publish', columns: ['Ideas', 'Writing', 'Editing', 'Scheduled', 'Published'], fields: [pick('Channel', 'Blog', 'Newsletter', 'Social', 'Video'), { name: 'Link', type: 'link' }] },
  { id: 'hiring', name: 'Hiring', says: 'Candidates, step by step', columns: ['Applied', 'First call', 'Interview', 'Offer', 'Decided'], fields: [{ name: 'Role', type: 'text' }, { name: 'Owner', type: 'person' }] },
]
