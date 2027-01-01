import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Agent, Board, Row } from '../types'
import {
  agentQuiet, agentTime, askedOf, askOf, asText, detailOf, doingOf, GROUPS, headlineOf, limitsOf, merge, moreAgents, parseLimits,
  parseSessions, rowQuiet, rowTime, saidOf, shownAgents, targetOf, withReadings, workingAgents,
} from './sessions'

const PANE = 'session-board'
const TITLE = 'Sessions'
// Looking whether the panel shows is free; reading the sessions costs the app about
// 0.1 s of processor time, and every open session runs its own copy.
const CHECK_MS = 5_000
const REFRESH_MS = 15_000
const COLLECT_TIMEOUT_MS = 10_000

const EMPTY: Board = { rows: [], limits: {}, readAt: 0, isPartial: false, problem: '' }
const board = atom({ plugin: 'session-board', key: 'board' } as const, EMPTY, {
  shape: 'board-4',
})

// The desktop app's own list: also has cloud sessions, failures and links.
const readList = async ($: EngineInterface) => {
  const answer = await $.mcp.call('ccd_session_mgmt', 'list_sessions', { limit: 100 })
  const text = answer.content.map(block => block.text ?? '').join('')
  if (answer.isError) throw new Error(text)
  return parseSessions(text)
}

// What this Mac's files tell: also has terminal sessions, agents and what each is doing.
const collect = async ($: EngineInterface) => {
  const ran = await $.process.run(
    ['osascript', '-l', 'JavaScript', `${$.plugin.root}/collect.js`],
    { timeoutMs: COLLECT_TIMEOUT_MS },
  )
  if (ran.exitCode !== 0) throw new Error(ran.stderr)
  return parseSessions(ran.stdout)
}

// Each session hears only of its own answers, so they share what they hear through this file. The menu
// bar app reads it too. Only on a Mac, where home folders are in /Users.
const limitsPath = async ($: EngineInterface) => {
  const home = (await $.env.get('HOME').catch(() => '')) ?? ''
  return home.startsWith('/Users/') ? `${home}/Library/Application Support/Claude Sessions/limits.json` : ''
}
const readLimits = async ($: EngineInterface) => {
  const path = await limitsPath($)
  // There is no file before the first answer.
  return path === '' ? {} : parseLimits(await $.fs.read(path).catch(() => ''))
}

let reading: Promise<void> | undefined
let triedAt = -Infinity

const readAll = async ($: EngineInterface) => {
  triedAt = await $.clock.now()
  const [listed, collected] = await Promise.allSettled([readList($), collect($)])
  if (listed.status === 'rejected' && collected.status === 'rejected') {
    const error: unknown = listed.reason
    const problem = String(error instanceof Error ? error.message : error).slice(0, 200)
    await update($, board, last => ({ ...last, problem }))
    return
  }
  const limits = await readLimits($)
  const now = await $.clock.now()
  const rows = merge(
    listed.status === 'fulfilled' ? listed.value : [],
    collected.status === 'fulfilled' ? collected.value : [],
    now,
  )
  await update($, board, () => ({ rows, limits, readAt: now, isPartial: listed.status === 'rejected', problem: '' }))
}

// Never two reads at once: whoever asks during one waits for it.
const refresh = ($: EngineInterface) =>
  (reading ??= readAll($).finally(() => {
    reading = undefined
  }))

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'sessions',
      description: 'Show an overview of your Claude sessions',
    })
    // In a terminal the overview is the answer to /sessions, not a panel.
    if (e.surface === 'terminal') return next(e)

    void $.ui.open({ id: PANE, title: TITLE })
    $.clock.every(CHECK_MS, async () => {
      if ((await $.clock.now()) - triedAt < REFRESH_MS) return
      const panes = await $.ui.panes()
      if (panes.some(pane => pane.id === PANE && pane.isShown)) await refresh($)
    })

    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    const path = await limitsPath($)
    // Without a subscription there are no limits. An empty file then tells the menu bar app not to wait for them.
    if (path !== '' && (e.rateLimits.length > 0 || !(await $.fs.exists(path)))) {
      const limits = withReadings(await readLimits($), e.rateLimits, await $.clock.now())
      // Without the file only the limits are missing, so nothing else may fail with it.
      await $.fs.write(path, JSON.stringify(limits)).catch(() => undefined)
    }
    return next(e)
  })

  on('command.run', { command: 'sessions' }, async $ => {
    if ((await $.session.surfaces()).includes('terminal')) {
      await refresh($)
      const { rows, limits, readAt, problem } = await read($, board)
      // It quotes other sessions, so it is for the person alone and not for Claude in this one.
      return { text: problem ? `Couldn't read your sessions: ${problem}` : asText(rows, limits, readAt), isTextDisplayOnly: true }
    }

    await $.ui.open({ id: PANE, title: TITLE })
    await refresh($)

    return { text: 'Sessions panel opened.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const { rows, limits, readAt, isPartial, problem } = await read($, board)
    const { headline, summary } = headlineOf(rows)

    const open = async (row: Row) => {
      const target = targetOf(row)
      if (!target) {
        $.ui.toast('This session has no link. Open it from the sidebar.')
        return
      }
      const ran = await $.process.run(['open', target])
      if (ran.exitCode !== 0) $.ui.toast(`Couldn't open "${row.title}".`)
    }

    const caption = (text: string) =>
      text !== '' && <Text dimColor size="caption" wrap="truncate-end">{text}</Text>

    // A time, or the warning said instead of it.
    const time = (text: string, warning: string) => (
      <Box flexShrink={0}>
        {warning !== ''
          ? <Text color="warning" size="caption">{warning}</Text>
          : <Text dimColor size="caption">{text}</Text>}
      </Box>
    )

    // One line: the title, what it does as far as there is room, and the time at the right edge.
    const agentLine = (agent: Agent) => (
      <Box justifyContent="space-between" gap={1} paddingLeft={2}>
        <Box flexShrink={1} minWidth={0} gap={1}>
          <Box flexShrink={1} minWidth={0}>
            <Text wrap="truncate-end">{agent.title}</Text>
          </Box>
          {agent.trouble !== '' && (
            <Box flexShrink={1} minWidth={0}>
              <Text color="warning" size="caption" wrap="truncate-end">{agent.trouble}</Text>
            </Box>
          )}
          {agent.trouble === '' && agent.doing !== '' && (
            <Box flexShrink={1} minWidth={0}>{caption(agent.doing)}</Box>
          )}
        </Box>
        {time(agentTime(agent, readAt), agentQuiet(agent, readAt))}
      </Box>
    )

    const session = (row: Row) => {
      const { shown, more } = shownAgents(row, readAt)
      const done = row.agents.length - workingAgents(row).length
      const quiet = rowQuiet(row, readAt)
      const about = [row.project, quiet === '' ? rowTime(row, readAt) : '', row.isFailed ? 'failed' : ''].filter(Boolean).join(' · ')
      const ask = askOf(row)
      const doing = doingOf(row)
      const said = saidOf(row)

      return (
        <Box flexDirection="column">
          <Box justifyContent="space-between" alignItems="center" gap={1}>
            <Box flexDirection="column" flexShrink={1} minWidth={0}>
              <Text bold wrap="truncate-end">{row.title}</Text>
              {quiet === '' ? caption(about) : (
                <Box gap={1}>
                  {about !== '' && <Box flexShrink={1} minWidth={0}>{caption(`${about} ·`)}</Box>}
                  {time('', quiet)}
                </Box>
              )}
              {caption(detailOf(row))}
              {caption(askedOf(row))}
            </Box>
            {(row.link !== '' || row.app !== '') && (
              <Button
                key={row.id}
                label={row.group === 'needs' && !row.isFailed ? 'Answer' : 'Open'}
                onPress={() => open(row)}
              />
            )}
          </Box>
          {ask !== '' && <Text>{ask}</Text>}
          {doing !== '' && (
            <Text color={row.trouble !== '' ? 'warning' : 'claude'} wrap="truncate-end">{doing}</Text>
          )}
          {said !== '' && <Text dimColor wrap="truncate-end">{said}</Text>}
          {shown.map(agentLine)}
          {more > 0 && <Box paddingLeft={2}>{caption(moreAgents(more))}</Box>}
          {done > 0 && (
            <Box paddingLeft={2}>{caption(`${done} ${done === 1 ? 'agent' : 'agents'} done`)}</Box>
          )}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" gap={1}>
        {problem !== '' && (
          <Text color="error">Couldn't read the session list: {problem}</Text>
        )}
        {readAt === 0 && problem === '' && <Text dimColor>Reading your sessions…</Text>}
        {readAt > 0 && (
          <Box flexDirection="column">
            <Text bold size="title">{headline}</Text>
            {summary !== '' && <Text dimColor>{summary}</Text>}
            {isPartial && caption("Cloud sessions can't be read right now.")}
          </Box>
        )}
        {limitsOf(limits, readAt).map(limit => (
          <Box flexDirection="column">
            <Box justifyContent="space-between" gap={1}>
              <Text size="caption">{limit.title}</Text>
              <Text size="caption" color={limit.isHigh ? 'warning' : undefined} dimColor={!limit.isHigh}>{limit.about}</Text>
            </Box>
            <Box backgroundColor="promptBorder" height={0.3}>
              <Box backgroundColor={limit.isHigh ? 'warning' : 'claude'} width={`${limit.width}%`} height={0.3} />
            </Box>
          </Box>
        ))}
        {GROUPS.map(group => {
          const mine = rows.filter(row => row.group === group.id)
          if (mine.length === 0) return null

          return (
            <Box flexDirection="column" gap={1}>
              <Text bold color={group.color}>
                {group.title} ({mine.length})
              </Text>
              {mine.map(session)}
            </Box>
          )
        })}
      </Box>
    )
  })
}
