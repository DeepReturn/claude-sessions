import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Agent, Board, Row } from '../types'
import { agentTime, asText, detailOf, GROUPS, headlineOf, merge, parseSessions, rowTime, targetOf, workingAgents } from './sessions'

const PANE = 'session-board'
const TITLE = 'Sessions'
// Looking whether the panel shows is free; reading the sessions costs the app about
// 0.1 s of processor time, and every open session runs its own copy.
const CHECK_MS = 5_000
const REFRESH_MS = 15_000
const COLLECT_TIMEOUT_MS = 10_000

const EMPTY: Board = { rows: [], readAt: 0, isPartial: false, problem: '' }
const board = atom({ plugin: 'session-board', key: 'board' } as const, EMPTY, {
  shape: 'board-2',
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
  const now = await $.clock.now()
  const rows = merge(
    listed.status === 'fulfilled' ? listed.value : [],
    collected.status === 'fulfilled' ? collected.value : [],
    now,
  )
  await update($, board, () => ({ rows, readAt: now, isPartial: listed.status === 'rejected', problem: '' }))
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

  on('command.run', { command: 'sessions' }, async $ => {
    if ((await $.session.surfaces()).includes('terminal')) {
      await refresh($)
      const { rows, readAt, problem } = await read($, board)
      return { text: problem ? `Couldn't read your sessions: ${problem}` : asText(rows, readAt) }
    }

    await $.ui.open({ id: PANE, title: TITLE })
    await refresh($)

    return { text: 'Sessions panel opened.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const { rows, readAt, isPartial, problem } = await read($, board)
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

    const agentLine = (agent: Agent) => (
      <Box flexDirection="column" paddingLeft={2}>
        <Box justifyContent="space-between" gap={1}>
          <Box flexShrink={1} minWidth={0}>
            <Text wrap="truncate-end">{agent.title}</Text>
          </Box>
          <Box flexShrink={0}>
            <Text dimColor size="caption">{agentTime(agent, readAt)}</Text>
          </Box>
        </Box>
        {caption([agent.type, agent.doing].filter(Boolean).join(' · '))}
      </Box>
    )

    const session = (row: Row) => {
      const working = workingAgents(row)
      const done = row.agents.length - working.length

      return (
        <Box flexDirection="column">
          <Box justifyContent="space-between" alignItems="center" gap={1}>
            <Box flexDirection="column" flexShrink={1} minWidth={0}>
              <Text bold wrap="truncate-end">{row.title}</Text>
              {caption([row.project, rowTime(row, readAt), row.isFailed ? 'failed' : ''].filter(Boolean).join(' · '))}
              {caption(detailOf(row))}
            </Box>
            {(row.link !== '' || row.app !== '') && (
              <Button
                key={row.id}
                label={row.group === 'needs' && !row.isFailed ? 'Answer' : 'Open'}
                onPress={() => open(row)}
              />
            )}
          </Box>
          {row.question !== '' && <Text>{row.question}</Text>}
          {row.group === 'working' && row.doing !== '' && (
            <Text color="claude" wrap="truncate-end">{row.doing}</Text>
          )}
          {working.map(agentLine)}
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
