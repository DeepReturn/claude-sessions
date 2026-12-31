import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Board, Row, Section } from '../types'

const PANE = 'session-board'
const TITLE = 'Sessions'
// Looking whether the panel shows is free; reading the list costs the app about
// 0.1 s of processor time, and every open session runs its own copy.
const CHECK_MS = 5_000
const REFRESH_MS = 15_000
const RECENT_MS = 10 * 60_000
const LINK_START = 'claude://claude.ai/'

const EMPTY: Board = { rows: [], readAt: 0, problem: '' }
const board = atom({ plugin: 'session-board', key: 'board' } as const, EMPTY, {
  shape: 'board-1',
})

const SECTIONS: { id: Section; title: string; color: 'warning' | 'claude' | 'success' }[] = [
  { id: 'needs', title: 'Needs you', color: 'warning' },
  { id: 'working', title: 'Working', color: 'claude' },
  { id: 'finished', title: 'Finished in the last 10 min', color: 'success' },
]

type Listed = {
  sessionId: string
  title?: string
  cwd?: string
  state?: string
  isRunning?: boolean
  lastActivityAt?: string
  link?: string
}

const projectOf = (cwd: string) =>
  (cwd.split('/.claude/worktrees/')[0] ?? cwd).split('/').filter(Boolean).pop() ?? ''

const sectionOf = (one: Listed, at: number, now: number): Section | undefined => {
  if (one.state === 'needs_input' || one.state === 'failed') return 'needs'
  if (one.state === 'working' || (one.state === undefined && one.isRunning)) return 'working'
  return now - at <= RECENT_MS ? 'finished' : undefined
}

const toRows = (list: Listed[], now: number): Row[] =>
  list
    .flatMap(one => {
      const at = Date.parse(one.lastActivityAt ?? '') || 0
      const section = sectionOf(one, at, now)
      if (!section) return []
      return [{
        id: one.sessionId,
        title: one.title || 'Untitled session',
        project: projectOf(one.cwd ?? ''),
        section,
        isFailed: one.state === 'failed',
        at,
        link: one.link ?? '',
      }]
    })
    .sort((a, b) => b.at - a.at)

const ago = (ms: number) => {
  const min = Math.floor(ms / 60_000)
  if (min < 1) return 'now'
  if (min < 60) return `${min} min`
  if (min < 24 * 60) return `${Math.floor(min / 60)} h`
  return `${Math.floor(min / (24 * 60))} d`
}

let isReading = false
let triedAt = -Infinity

const refresh = async ($: EngineInterface) => {
  if (isReading) return
  isReading = true
  try {
    triedAt = await $.clock.now()
    const answer = await $.mcp.call('ccd_session_mgmt', 'list_sessions', { limit: 100 })
    const text = answer.content.map(block => block.text ?? '').join('')
    if (answer.isError) throw new Error(text)
    const now = await $.clock.now()
    const rows = toRows(JSON.parse(text) as Listed[], now)
    await update($, board, () => ({ rows, readAt: now, problem: '' }))
  } catch (error) {
    const problem = String(error instanceof Error ? error.message : error).slice(0, 200)
    await update($, board, last => ({ ...last, problem }))
  } finally {
    isReading = false
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'sessions',
      description: 'Show the panel of your Claude sessions',
    })
    // The session list is the desktop app's; a terminal session has none.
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
    await $.ui.open({ id: PANE, title: TITLE })
    await refresh($)

    return { text: 'Sessions panel opened.' }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const { rows, readAt, problem } = await read($, board)

    const open = async (row: Row) => {
      if (!row.link.startsWith(LINK_START)) {
        $.ui.toast('This session has no link. Open it from the sidebar.')
        return
      }
      const ran = await $.process.run(['open', row.link])
      if (ran.exitCode !== 0) $.ui.toast(`Couldn't open "${row.title}".`)
    }

    return (
      <Box flexDirection="column" gap={1}>
        {problem !== '' && (
          <Text color="error">Couldn't read the session list: {problem}</Text>
        )}
        {readAt === 0 && problem === '' && <Text dimColor>Reading your sessions…</Text>}
        {readAt > 0 && rows.length === 0 && (
          <Text dimColor>Nothing running, and nothing needs you.</Text>
        )}
        {SECTIONS.map(section => {
          const mine = rows.filter(row => row.section === section.id)
          if (mine.length === 0) return null

          return (
            <Box flexDirection="column">
              <Text bold color={section.color}>
                {section.title} ({mine.length})
              </Text>
              {mine.map(row => (
                <Box justifyContent="space-between" alignItems="center" gap={1}>
                  <Box flexDirection="column" flexShrink={1} minWidth={0}>
                    <Text wrap="truncate-end">{row.title}</Text>
                    <Text dimColor size="caption" wrap="truncate-end">
                      {[row.project, ago(readAt - row.at), row.isFailed ? 'failed' : '']
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </Box>
                  <Button key={row.id} label="Open" onPress={() => open(row)} />
                </Box>
              ))}
            </Box>
          )
        })}
      </Box>
    )
  })
}
