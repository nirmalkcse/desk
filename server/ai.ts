/*
 * AI assist. Runs on the server so the API key never reaches the browser,
 * and only when a person clicks one of the AI buttons.
 */
import Anthropic from '@anthropic-ai/sdk'

export type Task = 'breakdown' | 'recap' | 'standup' | 'weekly' | 'ask'
export class AiError extends Error { constructor(public code: 'ai-off' | 'declined' | 'too-large' | 'bad-request' | 'busy' | 'failed', msg: string = code) { super(msg) } }

const MODEL = 'claude-opus-5-5'
const MAX_INPUT = 60_000 // characters; larger inputs are refused, never silently cut

const str = { type: 'string' } as const
const strs = { type: 'array', items: str } as const
const obj = (props: Record<string, unknown>) => ({ type: 'object', properties: props, required: Object.keys(props), additionalProperties: false })

const TASKS: Record<Task, { effort: 'low' | 'medium'; schema: Record<string, unknown>; system: string }> = {
  breakdown: {
    effort: 'low',
    schema: obj({ steps: strs }),
    system: 'You help a student or engineer start a piece of work. Split the task into 3 to 7 concrete first steps, in order. Each step is a short imperative phrase under 70 characters that someone could finish in one sitting. No numbering, no filler steps like "review" unless the work needs it.',
  },
  recap: {
    effort: 'medium',
    schema: obj({ summary: str, decisions: strs, actions: { type: 'array', items: obj({ title: str, owner: str }) } }),
    system: 'You write the recap of a study or project room session from its shared notes and chat. summary: 2 to 4 plain sentences on what the group worked on. decisions: things the group agreed, each one line; empty if none. actions: follow-ups with an owner name taken from the text, or "" when nobody was named. Use only what the notes and chat say.',
  },
  standup: {
    effort: 'low',
    schema: obj({ yesterday: strs, today: strs, blockers: strs }),
    system: 'You draft a short standup update from a person\'s recent task activity. yesterday: what they finished or moved forward. today: what is due or in progress next. blockers: overdue or stuck items worth flagging; empty if none. Each item one short line, first person, no preamble.',
  },
  weekly: {
    effort: 'medium',
    schema: obj({ note: str, wins: strs, slipped: strs, next: strs }),
    system: 'You draft a calm weekly review from a person\'s logbook. note: two warm, specific sentences about the week, no hype. wins: notable finished work. slipped: overdue or unfinished items, stated neutrally. next: 3 suggested priorities for next week drawn from their open cards. Short lines.',
  },
  ask: {
    effort: 'medium',
    schema: obj({ answer: str, cardIds: strs }),
    system: 'You answer questions about the person\'s own task workspace, using only the cards provided as JSON. Answer in at most 4 short sentences. If the cards do not contain the answer, say so plainly. cardIds: ids of the cards your answer relies on, most relevant first, at most 5.',
  },
}

let client: Anthropic | null = null
function getClient() {
  if (process.env.DESK_AI === 'off') throw new AiError('ai-off')
  try { return (client ??= new Anthropic()) } catch { throw new AiError('ai-off') } // no key or sign-in configured
}

const isStrArr = (v: unknown) => Array.isArray(v) && v.every(x => typeof x === 'string')
function valid(task: Task, v: any): boolean {
  if (!v || typeof v !== 'object') return false
  switch (task) {
    case 'breakdown': return isStrArr(v.steps) && v.steps.length > 0
    case 'recap': return typeof v.summary === 'string' && isStrArr(v.decisions) && Array.isArray(v.actions) && v.actions.every((a: any) => typeof a?.title === 'string' && typeof a?.owner === 'string')
    case 'standup': return isStrArr(v.yesterday) && isStrArr(v.today) && isStrArr(v.blockers)
    case 'weekly': return typeof v.note === 'string' && isStrArr(v.wins) && isStrArr(v.slipped) && isStrArr(v.next)
    case 'ask': return typeof v.answer === 'string' && isStrArr(v.cardIds)
  }
}

export async function runAi(task: Task, input: unknown): Promise<unknown> {
  const spec = TASKS[task]
  if (!spec) throw new AiError('bad-request')
  const text = typeof input === 'string' ? input : JSON.stringify(input)
  if (text.length > MAX_INPUT) throw new AiError('too-large')
  const c = getClient()
  let res
  try {
    res = await c.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default', // if the model declines, Anthropic re-runs the request on its recommended fallback
      system: spec.system,
      output_config: { effort: spec.effort, format: { type: 'json_schema', schema: spec.schema } },
      messages: [{ role: 'user', content: `Today is ${new Date().toDateString()}.\n\n${text}` }],
    })
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new AiError('ai-off')
    if (e instanceof Anthropic.RateLimitError) throw new AiError('busy')
    if (e instanceof Anthropic.APIError) throw new AiError('failed', `api ${e.status}`)
    if (e instanceof Error && /api key|apiKey|auth/i.test(e.message)) throw new AiError('ai-off')
    throw e
  }
  if (res.stop_reason === 'refusal') throw new AiError('declined')
  const block = res.content.find(b => b.type === 'text')
  let out: unknown
  try { out = JSON.parse(block && block.type === 'text' ? block.text : '') } catch { throw new AiError('failed', 'unparseable') }
  if (!valid(task, out)) throw new AiError('failed', 'invalid shape')
  return out
}

// A small per-client budget so a shared server can't be used to run up the bill.
const hits = new Map<string, number[]>()
export function allow(key: string, max = Number(process.env.DESK_AI_PER_HOUR ?? 40)) {
  const now = Date.now(), list = (hits.get(key) ?? []).filter(t => now - t < 3600_000)
  if (list.length >= max) { hits.set(key, list); return false }
  list.push(now); hits.set(key, list); return true
}
