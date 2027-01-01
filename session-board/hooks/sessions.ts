import type { Agent, Group, Row } from '../types'

const RECENT_MS = 10 * 60_000
const LINK_START = 'claude://claude.ai/'

// Most urgent first: a session that two sources place differently goes in the first.
export const GROUPS: { id: Group; title: string; color: 'warning' | 'claude' | 'success' }[] = [
  { id: 'needs', title: 'Needs you', color: 'warning' },
  { id: 'working', title: 'Working', color: 'claude' },
  { id: 'background', title: 'Still running in the background', color: 'claude' },
  { id: 'finished', title: 'Finished in the last 10 min', color: 'success' },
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
  startedAt: numberOf(one.startedAt),
  isWorking: one.isWorking === true,
})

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
    contextTokens: numberOf(one.contextTokens),
    isFailed: false,
    at: numberOf(one.at),
    startedAt: numberOf(one.startedAt),
    question: textOf(one.question, 160),
    doing: textOf(one.doing),
    agents: fieldsOf(one.agents).map(toAgent),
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
    branch: '', where: '', model: '', contextTokens: 0, startedAt: 0, question: '', doing: '', agents: [],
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

export const merge = (listed: Fields[], collected: Fields[], now: number): Row[] => {
  const found = new Map(collected.flatMap(one => fromCollected(one) ?? []).map(row => [row.id, row]))
  const rows = listed.flatMap(one => fromListed(one, found.get(String(one.sessionId)), now) ?? [])
  for (const row of rows) found.delete(row.id)
  return [...rows, ...found.values()].sort((a, b) => b.at - a.at)
}

/** What `open` may be given for this session, or ''. */
export const targetOf = (row: Row) => (row.link.startsWith(LINK_START) ? row.link : row.app)

const span = (ms: number) => {
  const min = Math.floor(ms / 60_000)
  if (min < 1) return 'now'
  if (min < 60) return `${min} min`
  if (min < 24 * 60) return `${Math.floor(min / 60)} h`
  return `${Math.floor(min / (24 * 60))} d`
}
const since = (at: number, now: number) => (at ? span(now - at) : '')
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const joined = (...parts: string[]) => parts.filter(Boolean).join(' · ')

export const workingAgents = (row: Row) => row.agents.filter(agent => agent.isWorking)
export const agentTime = (agent: Agent, now: number) => since(agent.startedAt, now)
/** How long it works or, for the others, how long ago it stopped. */
export const rowTime = (row: Row, now: number) =>
  since((row.group === 'working' && row.startedAt) || row.at, now)
export const detailOf = (row: Row) =>
  joined(row.branch, row.where, row.model, row.contextTokens ? `${Math.round(row.contextTokens / 1000)}k tokens` : '')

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

/** The overview as plain text, for a terminal. */
export const asText = (rows: Row[], now: number) => {
  const line = (title: string, about: string[], more: string) => {
    const known = about.filter(Boolean).join(', ')
    return title + (known && ` (${known})`) + (more && `: ${more}`)
  }
  const { headline, summary } = headlineOf(rows)
  const groups = GROUPS.flatMap(group => {
    const mine = rows.filter(row => row.group === group.id)
    if (mine.length === 0) return []
    return ['', group.title, ...mine.flatMap(row => [
      `- ${line(row.title, [row.project, rowTime(row, now), row.isFailed ? 'failed' : ''], row.question || (row.group === 'working' ? row.doing : ''))}`,
      ...workingAgents(row).map(agent => `  - ${line(agent.title, [agent.type, agentTime(agent, now)], agent.doing)}`),
    ])]
  })
  return [headline, summary, ...groups].filter((one, i) => one !== '' || i > 1).join('\n')
}
