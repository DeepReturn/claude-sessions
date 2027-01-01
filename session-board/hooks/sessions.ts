import type { Agent, Group, Limits, Row } from '../types'

const RECENT_MS = 60 * 60_000
const QUIET_MS = 5 * 60_000
const MOST_AGENTS = 5
const LINK_START = 'claude://claude.ai/'

// Most urgent first: a session that two sources place differently goes in the first.
export const GROUPS: { id: Group; title: string; color: 'warning' | 'claude' | 'success' }[] = [
  { id: 'needs', title: 'Needs you', color: 'warning' },
  { id: 'working', title: 'Working', color: 'claude' },
  { id: 'background', title: 'Still running in the background', color: 'claude' },
  { id: 'finished', title: 'Finished in the last hour', color: 'success' },
]

type Fields = Record<string, unknown>

// Titles and questions come from elsewhere: one line, no control or direction-changing characters.
const textOf = (value: unknown, most = 200) => {
  if (typeof value !== 'string') return ''
  const line = [...value.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069\s]+/gu, ' ').trim()]
  return line.length > most ? `${line.slice(0, most - 1).join('')}…` : line.join('')
}
const numberOf = (value: unknown) => (typeof value === 'number' && value > 0 ? value : 0)
const fieldsOf = (value: unknown): Fields[] =>
  Array.isArray(value) ? value.filter(one => typeof one === 'object' && one !== null) : []

export const parseSessions = (json: string): Fields[] => {
  const list: unknown = JSON.parse(json)
  if (!Array.isArray(list)) throw new Error('The answer is not a list.')
  return fieldsOf(list)
}

const projectOf = (cwd: string) =>
  (cwd.split('/.claude/worktrees/')[0] ?? cwd).split('/').filter(Boolean).pop() ?? ''

const toAgent = (one: Fields): Agent => ({
  title: textOf(one.title) || 'Agent',
  type: textOf(one.type),
  doing: textOf(one.doing),
  trouble: textOf(one.trouble),
  startedAt: numberOf(one.startedAt),
  at: numberOf(one.at),
  isWorking: one.isWorking === true,
})

// Those at work in the order they started, then those that finished last.
const byWork = (a: Agent, b: Agent) =>
  Number(b.isWorking) - Number(a.isWorking) || (a.isWorking ? a.startedAt - b.startedAt : b.at - a.at)

/** A session as session-board/collect.js prints it; its BLANK names the fields. */
const fromCollected = (one: Fields): Row | undefined => {
  const id = typeof one.key === 'string' ? one.key : ''
  const group = GROUPS.find(({ id }) => id === one.group)?.id
  if (!id || !group) return undefined
  const opens = typeof one.opens === 'string' ? one.opens : ''

  return {
    id,
    group,
    title: textOf(one.title) || 'Untitled session',
    project: textOf(one.project),
    branch: textOf(one.branch),
    where: one.where === 'Claude app' ? '' : textOf(one.where),
    model: textOf(one.model),
    isFailed: false,
    at: numberOf(one.at),
    startedAt: numberOf(one.startedAt),
    lastAt: numberOf(one.lastAt),
    question: textOf(one.question, 160),
    asked: textOf(one.asked),
    doing: textOf(one.doing),
    trouble: textOf(one.trouble),
    said: textOf(one.said),
    agents: fieldsOf(one.agents).map(toAgent).sort(byWork),
    link: /^local_[\w-]+$/.test(opens) ? `${LINK_START}epitaxy/${opens}` : '',
    app: opens.startsWith('/') ? opens : '',
  }
}

const listedGroup = (one: Fields, at: number, now: number): Group | undefined => {
  if (one.state === 'needs_input' || one.state === 'failed') return 'needs'
  if (one.state === 'working' || (one.state === undefined && one.isRunning)) return 'working'
  return now - at <= RECENT_MS ? 'finished' : undefined
}

/** A session of the app's list, with what collect.js knows about the same one. */
const fromListed = (one: Fields, found: Row | undefined, now: number): Row | undefined => {
  const id = typeof one.sessionId === 'string' ? one.sessionId : ''
  const at = Date.parse(String(one.lastActivityAt)) || 0
  const mine = listedGroup(one, at, now)
  const group = GROUPS.find(({ id }) => id === mine || id === found?.group)?.id
  if (!id || !group) return undefined

  return {
    branch: '', where: '', model: '', startedAt: 0, lastAt: 0, question: '', asked: '', doing: '', trouble: '', said: '', agents: [],
    ...found,
    id,
    group,
    title: textOf(one.title) || found?.title || 'Untitled session',
    project: textOf(projectOf(textOf(one.cwd, 1000))) || found?.project || '',
    isFailed: one.state === 'failed',
    at: (found?.group === group && found.at) || at,
    link: typeof one.link === 'string' ? one.link : found?.link ?? '',
    app: '',
  }
}

export const workingAgents = (row: Row) => row.agents.filter(agent => agent.isWorking)

const groupIndex = (row: Row) => GROUPS.findIndex(({ id }) => id === row.group)
// Who needs you: first the one that holds the most agents up, then the one that waits longest.
// The others: the latest first; of those working, the one that started latest.
const sinceOf = (row: Row) => (row.group === 'working' && row.startedAt) || row.at
const byUrgency = (a: Row, b: Row) => {
  if (a.group !== b.group) return groupIndex(a) - groupIndex(b)
  if (a.group !== 'needs') return sinceOf(b) - sinceOf(a)
  return workingAgents(b).length - workingAgents(a).length || a.at - b.at
}

export const merge = (listed: Fields[], collected: Fields[], now: number): Row[] => {
  const found = new Map(collected.flatMap(one => fromCollected(one) ?? []).map(row => [row.id, row]))
  const rows = listed.flatMap(one => fromListed(one, found.get(String(one.sessionId)), now) ?? [])
  for (const row of rows) found.delete(row.id)
  return [...rows, ...found.values()].sort(byUrgency)
}

/** What `open` may be given for this session, or ''. */
export const targetOf = (row: Row) => (row.link.startsWith(LINK_START) ? row.link : row.app)

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
// With the minutes past the hour for how long something lasts; without for how long ago it was.
const span = (ms: number, isAgo = false) => {
  const min = Math.floor(ms / 60_000)
  if (min < 1) return isAgo ? 'just now' : 'just started'
  const text =
    min >= 24 * 60 ? plural(Math.floor(min / (24 * 60)), 'day')
    : min < 60 ? `${min} min`
    : `${Math.floor(min / 60)} h${min % 60 && !isAgo ? ` ${min % 60} min` : ''}`
  return isAgo ? `${text} ago` : text
}
const since = (at: number, now: number, isAgo = false) => (at ? span(now - at, isAgo) : '')
const joined = (...parts: string[]) => parts.filter(Boolean).join(' · ')

const quiet = (lastAt: number, now: number) =>
  lastAt > 0 && now - lastAt > QUIET_MS ? `quiet ${span(now - lastAt)}` : ''
/** 'quiet 9 min' for one at work that wrote nothing for a while, else ''. Said instead of its time. */
export const agentQuiet = (agent: Agent, now: number) => (agent.isWorking ? quiet(agent.at, now) : '')
/** A session waiting for its agents writes nothing itself, so it isn't quiet while they work. */
export const rowQuiet = (row: Row, now: number) =>
  row.group === 'working' && workingAgents(row).length === 0 ? quiet(row.lastAt, now) : ''

/** The working agents to show, and how many more there are. Those with a warning are never left out first. */
export const shownAgents = (row: Row, now: number): { shown: Agent[]; more: number } => {
  const working = workingAgents(row)
  if (working.length <= MOST_AGENTS) return { shown: working, more: 0 }
  const hasWarning = (agent: Agent) => agent.trouble !== '' || agentQuiet(agent, now) !== ''
  const shown = [...working.filter(hasWarning), ...working.filter(agent => !hasWarning(agent))].slice(0, MOST_AGENTS)
  return { shown, more: working.length - MOST_AGENTS }
}
export const moreAgents = (more: number) => `${more} more ${more === 1 ? 'agent' : 'agents'}`

export const agentTime = (agent: Agent, now: number) => since(agent.startedAt, now)
/** How long it works or, for the others, how long ago it stopped. */
export const rowTime = (row: Row, now: number) =>
  since(sinceOf(row), now, row.group === 'needs' || row.group === 'finished')
/** Branch and model, for the sessions you may act on. */
export const detailOf = (row: Row) =>
  row.group === 'needs' || row.group === 'working' ? joined(row.branch, row.where, row.model) : ''
/** What it asks; a session that needs you without a question waits for your reply. */
export const askOf = (row: Row) =>
  row.question || (row.group === 'needs' && !row.isFailed ? 'Waiting for your reply' : '')
/** What the person asked of it. */
export const askedOf = (row: Row) => (row.asked !== '' ? `You asked: ${row.asked}` : '')
/** What a working session does; trouble is said instead. */
export const doingOf = (row: Row) => (row.group === 'working' ? row.trouble || row.doing : '')
/** The last thing a finished session said. */
export const saidOf = (row: Row) => (row.group === 'finished' ? row.said : '')

/** The two lines at the top. A working session counts as one agent, beside those it started. */
export const headlineOf = (rows: Row[]): { headline: string; summary: string } => {
  const counts = rows.map(row => (row.group === 'working' ? 1 : 0) + workingAgents(row).length)
  const agents = counts.reduce((sum, n) => sum + n, 0)
  const needs = rows.filter(row => row.group === 'needs').length
  const needYou = needs === 1 ? 'needs you' : 'need you'
  if (agents > 0) {
    return {
      headline: `${plural(agents, 'agent')} working`,
      summary: joined(`in ${plural(counts.filter(Boolean).length, 'session')}`, needs ? `${needs} ${needYou}` : ''),
    }
  }
  if (needs > 0) return { headline: `${plural(needs, 'session')} ${needYou}`, summary: '' }
  return { headline: 'All quiet', summary: 'Nothing is running, and nothing needs you.' }
}

const LIMITS = [
  { id: 'five_hour', title: 'Session limit' },
  { id: 'seven_day', title: 'Weekly limit' },
] as const
const HIGH = 80

/** The limits in the file that all sessions share. Whatever is wrong in it is left out. */
export const parseLimits = (json: string): Limits => {
  let all: unknown
  try { all = JSON.parse(json) } catch { return {} }
  const limits: Limits = {}
  for (const { id } of LIMITS) {
    const [one] = fieldsOf([(all as Fields | null)?.[id]])
    if (one && typeof one.percent === 'number') {
      limits[id] = { percent: Math.max(0, one.percent), resetsAt: numberOf(one.resetsAt), at: numberOf(one.at) }
    }
  }
  return limits
}

/** What Claude Code tells after an answer. It leaves out a limit that it has no reading of. */
export const withReadings = (
  limits: Limits, readings: readonly { kind: string; percentUsed: number; resetsAt?: string }[], now: number,
): Limits => {
  const all = { ...limits }
  for (const { kind, percentUsed, resetsAt } of readings) {
    const limit = LIMITS.find(({ id }) => id === kind)
    if (limit) all[limit.id] = { percent: percentUsed, resetsAt: Date.parse(resetsAt ?? '') || 0, at: now }
  }
  return all
}

/** Each known limit, ready to show. Once it was reset, only the next answer tells how much is used. */
export const limitsOf = (limits: Limits, now: number) =>
  LIMITS.flatMap(({ id, title }) => {
    const one = limits[id]
    if (!one) return []
    const isOver = one.resetsAt > 0 && one.resetsAt <= now
    const percent = isOver ? 0 : Math.round(one.percent)
    const reset = one.resetsAt > 0 ? `resets in ${span(Math.max(60_000, one.resetsAt - now))}` : ''
    return [{
      id, title, width: Math.min(100, percent), isHigh: percent >= HIGH,
      about: isOver ? 'was reset' : joined(`${percent}% used`, reset),
    }]
  })

/** The overview as plain text, for a terminal. */
export const asText = (rows: Row[], limits: Limits, now: number) => {
  const line = (title: string, about: string[], more: string) => {
    const known = about.filter(Boolean).join(', ')
    return title + (known && ` (${known})`) + (more && `: ${more}`)
  }
  const { headline, summary } = headlineOf(rows)
  const groups = GROUPS.flatMap(group => {
    const mine = rows.filter(row => row.group === group.id)
    if (mine.length === 0) return []
    return ['', group.title, ...mine.flatMap(row => {
      const { shown, more } = shownAgents(row, now)
      return [
        `- ${line(row.title, [row.project, rowQuiet(row, now) || rowTime(row, now), row.isFailed ? 'failed' : ''], askOf(row) || doingOf(row) || saidOf(row))}`,
        ...(row.asked !== '' ? [`  ${askedOf(row)}`] : []),
        ...shown.map(agent => `  - ${line(agent.title, [agent.type, agentQuiet(agent, now) || agentTime(agent, now)], agent.trouble || agent.doing)}`),
        ...(more > 0 ? [`  - ${moreAgents(more)}`] : []),
      ]
    })]
  })
  const used = limitsOf(limits, now).map(one => `${one.title}: ${one.about}`)
  return [headline, summary, ...groups, ...(used.length > 0 ? ['', ...used] : [])].filter((one, i) => one !== '' || i > 1).join('\n')
}
