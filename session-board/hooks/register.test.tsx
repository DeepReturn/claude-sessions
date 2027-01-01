import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'session-board',
  component: 'Pane',
  requestId: 'session-board',
  props: {
    title: 'Sessions',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const COMMAND = {
  command: 'sessions',
  args: '',
  origin: { kind: 'composer' },
  presentation: { isFullscreen: false, columns: 100 },
} as const

const NOW = Date.parse('2026-12-31T10:00:00Z')
const one = (id: string, state: string, minutesAgo: number) => ({
  sessionId: id,
  title: `Title ${id}`,
  cwd: `/Users/x/projects/${id}-repo/.claude/worktrees/w`,
  state,
  lastActivityAt: new Date(NOW - minutesAgo * 60_000).toISOString(),
  link: `claude://claude.ai/epitaxy/${id}`,
})

test('lists by need, hides old idle ones, and opens a session', async ($, on) => {
  mock.clock(on, { now: NOW })
  let list = [
    one('old', 'idle', 11),
    one('done', 'unread', 9),
    one('busy', 'working', 0),
    one('ask', 'needs_input', 3000),
  ]
  const opened: string[][] = []
  on('command.register', () => ({ value: { command: 'sessions' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('mcp.call', () => ({
    value: { content: [{ type: 'text', text: JSON.stringify(list) }], isError: false },
  }))
  on('process.run', (_, e) => {
    opened.push([...e.argv])
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('command.run', () => ({ text: '' }))

  await $.command.run(COMMAND)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  expect(texts).toEqual([
    'Needs you (1)', 'Title ask', 'ask-repo · 2 d',
    'Working (1)', 'Title busy', 'busy-repo · now',
    'Finished in the last 10 min (1)', 'Title done', 'done-repo · 9 min',
  ])
  await ui.press({ key: 'ask' })
  expect(opened).toEqual([['open', 'claude://claude.ai/epitaxy/ask']])

  list = []
  await $.command.run(COMMAND)
  expect(await ui.find({ type: 'Text', text: /Nothing running/ })).toBeDefined()
  await ui.unmount()
})

test('refreshes while shown, rests while hidden, and keeps the last list when a read fails', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  let answer = { text: JSON.stringify([one('a', 'working', 0)]), isError: false }
  on('command.register', () => ({ value: { command: 'sessions' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  let isShown = true
  let reads = 0
  on('ui.panes', () => ({
    value: [{ id: 'session-board', title: 'Sessions', isShown, isFocused: false, isPlaced: true }],
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('mcp.call', () => {
    reads++
    return { value: { content: [{ type: 'text', text: answer.text }], isError: answer.isError } }
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(5_000)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /Working \(1\)/ })).toBeDefined()

  answer = { text: JSON.stringify([one('a', 'needs_input', 0)]), isError: false }
  await clock.advance(15_000)
  expect(await ui.find({ type: 'Text', text: /Needs you \(1\)/ })).toBeDefined()

  answer = { text: 'not reachable', isError: true }
  await clock.advance(15_000)
  expect(await ui.find({ type: 'Text', text: /not reachable/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Needs you \(1\)/ })).toBeDefined()
  expect(reads).toBe(3)

  isShown = false
  await clock.advance(60_000)
  expect(reads).toBe(3)
  await ui.unmount()
})

test('marks a failed session, and opens nothing but Claude links', async ($, on) => {
  mock.clock(on, { now: NOW })
  const list = [{ ...one('a', 'failed', 1), link: 'https://example.com/' }]
  let opens = 0
  const toasts: string[] = []
  on('mcp.call', () => ({
    value: { content: [{ type: 'text', text: JSON.stringify(list) }], isError: false },
  }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  on('process.run', () => {
    opens++
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('command.run', () => ({ text: '' }))

  await $.command.run(COMMAND)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /a-repo · 1 min · failed/ })).toBeDefined()
  await ui.press({ key: 'a' })
  expect(opens).toBe(0)
  expect(toasts.length).toBe(1)
  await ui.unmount()
})

test('stays closed in a terminal session', async ($, on) => {
  let opens = 0
  mock.clock(on, { now: NOW })
  on('command.register', () => ({ value: { command: 'sessions' } }))
  on('ui.open', () => {
    opens++
    return { value: { isPlaced: true } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  expect(opens).toBe(0)
})
