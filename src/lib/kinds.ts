// What a space is for. Picks its icon; guessed from the name until someone chooses.
export type SpaceKind = 'general' | 'course' | 'project' | 'career' | 'research' | 'team' | 'personal' | 'finance' | 'event' | 'ideas'

export const KINDS: { k: SpaceKind; name: string }[] = [
  { k: 'general', name: 'General' }, { k: 'course', name: 'Course' }, { k: 'project', name: 'Project' },
  { k: 'career', name: 'Career' }, { k: 'research', name: 'Research' }, { k: 'team', name: 'Team' },
  { k: 'personal', name: 'Personal' }, { k: 'finance', name: 'Finance' }, { k: 'event', name: 'Event' }, { k: 'ideas', name: 'Ideas' },
]

// Order matters: "Exam prep · Corporate finance" is a course before it is finance.
const RULES: [SpaceKind, RegExp][] = [
  ['course', /\b(course|class|lecture|module|semester|exam|study|syllabus|tutorial|mba|cfa|gmat)\b/i],
  ['career', /\b(recruit\w*|intern\w*|job|jobs|career|interview\w*|application\w*|resume|cv|offer)\b/i],
  ['project', /\b(project|capstone|app|build|launch|product|startup|mvp|sprint|feature|release)\b/i],
  ['research', /\b(research|case|thesis|paper|analysis|strategy|market|survey|report)\b/i],
  ['team', /\b(team|club|society|group|committee|chapter|squad)\b/i],
  ['finance', /\b(budget|money|finance|invest\w*|portfolio|expenses?|tax)\b/i],
  ['event', /\b(event|trip|travel|wedding|conference|summit|party|festival|offsite)\b/i],
  ['personal', /\b(home|personal|life|family|health|habit\w*|fitness|chores)\b/i],
  ['ideas', /\b(ideas?|brainstorm\w*|notes|journal|someday|backlog of ideas)\b/i],
]

export const guessKind = (name: string): SpaceKind => RULES.find(([, re]) => re.test(name))?.[0] ?? 'general'
export const kindOf = (sp: { name: string; kind?: SpaceKind }): SpaceKind => sp.kind ?? guessKind(sp.name)
