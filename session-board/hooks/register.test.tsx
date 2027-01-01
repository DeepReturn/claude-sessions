import type { On } from 'claude-code'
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

// A session as collect.js prints it: its BLANK, with what the test sets.
const collected = (key: string, group: string, fields: object = {}) => ({
  key, opens: key, group, title: `Collected ${key}`, project: 'web-shop', branch: '', where: 'Claude app',
  at: NOW, startedAt: NOW, question: '', doing: '', model: '', contextTokens: 0, commands: [], agents: [],
  ...fields,
})
const agent = (id: string, title: string, minutes: number, isWorking = true) => ({
  id, title, type: 'builder', doing: 'Editing export.ts', startedAt: NOW - minutes * 60_000, at: NOW, isWorking,
})

const ran = (stdout = '', exitCode = 0) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

// Stands for the engine. A source left out fails: the tool isn't there, or osascript isn't.
const engine = (on: On, sources: { list?: object[]; collected?: object[]; surface?: 'desktop' | 'terminal' }) => {
  const seen = { opened: [] as string[][], collects: [] as string[], lists: 0, panes: 0, toasts: [] as string[], isShown: true }
  on('command.register', () => ({ value: { command: 'sessions' } }))
  on('command.run', () => ({ text: '' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.surfaces', () => ({ value: [sources.surface ?? 'desktop'] }))
  on('ui.open', () => {
    seen.panes++
    return { value: { isPlaced: true } }
  })
  on('ui.panes', () => ({
    value: [{ id: 'session-board', title: 'Sessions', isShown: seen.isShown, isFocused: false, isPlaced: true }],
  }))
  on('ui.toast', (_, e) => {
    seen.toasts.push(e.text)
    return { value: undefined }
  })
  on('mcp.call', () => {
    seen.lists++
    const text = sources.list ? JSON.stringify(sources.list) : 'no such server'
    return { value: { content: [{ type: 'text', text }], isError: !sources.list } }
  })
  on('process.run', (_, e) => {
    if (e.argv[0] !== 'osascript') {
      seen.opened.push([...e.argv])
      return ran()
    }
    seen.collects.push(e.argv.join(' '))
    if (!sources.collected) throw new Error('spawn osascript ENOENT')
    return ran(JSON.stringify(sources.collected))
  })
  return seen
}

test('lists by need, hides old idle ones, and opens a session', async ($, on) => {
  mock.clock(on, { now: NOW })
  const list = [
    one('old', 'idle', 11),
    one('done', 'unread', 9),
    one('busy', 'working', 0),
    one('ask', 'needs_input', 3000),
  ]
  const sources = { list }
  const { opened } = engine(on, sources)

  await $.command.run(COMMAND)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  expect(texts).toEqual([
    '1 agent working', 'in 1 session · 1 needs you',
    'Needs you (1)', 'Title ask', 'ask-repo · 2 d',
    'Working (1)', 'Title busy', 'busy-repo · now',
    'Finished in the last 10 min (1)', 'Title done', 'done-repo · 9 min',
  ])
  await ui.press({ key: 'ask' })
  expect(opened).toEqual([['open', 'claude://claude.ai/epitaxy/ask']])

  sources.list = []
  await $.command.run(COMMAND)
  expect(await ui.find({ type: 'Text', text: /All quiet/ })).toBeDefined()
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
  const { opened, toasts } = engine(on, { list })

  await $.command.run(COMMAND)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /a-repo · 1 min · failed/ })).toBeDefined()
  await ui.press({ key: 'a' })
  expect(opened).toEqual([])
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

test('adds what the Mac knows to the listed sessions, and the sessions the list lacks', async ($, on) => {
  mock.clock(on, { now: NOW })
  const seen = engine(on, {
    list: [one('local_a', 'working', 3), one('local_b', 'idle', 60), one('local_c', 'idle', 60)],
    collected: [
      collected('local_a', 'working', {
        startedAt: NOW - 34 * 60_000, doing: 'Waiting for its agents', branch: 'csv-export', model: 'Opus 5.6', contextTokens: 153_700,
      }),
      collected('local_b', 'background', { at: NOW - 48 * 60_000 }),
      collected('812.json', 'needs', { opens: '/Applications/Terminal.app', where: 'Terminal', question: 'Keep old\u001b[2J\nlinks?' }),
      collected('tmux.json', 'finished', { opens: '' }),
    ],
  })

  await $.command.run(COMMAND)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  expect(texts).toEqual([
    '1 agent working', 'in 1 session · 1 needs you',
    'Needs you (1)', 'Collected 812.json', 'web-shop · now', 'Terminal', 'Keep old [2J links?',
    'Working (1)', 'Title local_a', 'local_a-repo · 34 min', 'csv-export · Opus 5.6 · 154k tokens', 'Waiting for its agents',
    'Still running in the background (1)', 'Title local_b', 'local_b-repo · 48 min',
    'Finished in the last 10 min (1)', 'Collected tmux.json', 'web-shop · now',
  ])
  expect(seen.collects.length).toBe(1)
  expect(seen.collects[0]).toMatch(/^osascript -l JavaScript \/.*\/collect\.js$/)

  await ui.press({ key: '812.json' })
  await ui.press({ key: 'local_a' })
  expect(seen.opened).toEqual([['open', '/Applications/Terminal.app'], ['open', 'claude://claude.ai/epitaxy/local_a']])
  expect(await ui.find({ type: 'Button', key: 'tmux.json' })).toBeUndefined()
  await ui.unmount()
})

test('shows the agents at work in each session, and counts them in the headline', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on, {
    list: [one('local_a', 'working', 0), one('local_b', 'idle', 60)],
    collected: [
      collected('local_a', 'working', { agents: [agent('1', 'Build the button', 6), agent('2', 'Write tests', 4), agent('3', 'Find invoices', 9, false)] }),
      collected('local_b', 'background', { agents: [agent('4', 'Review the format', 75)] }),
    ],
  })

  await $.command.run(COMMAND)
  for (const surface of ['desktop', 'terminal', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    expect(texts.slice(0, 2)).toEqual(['4 agents working', 'in 2 sessions'])
    const from = texts.indexOf('Build the button')
    expect(texts.slice(from, from + 7)).toEqual([
      'Build the button', '6 min', 'builder · Editing export.ts',
      'Write tests', '4 min', 'builder · Editing export.ts', '1 agent done',
    ])
    expect(texts).toContain('Review the format')
    expect(texts).toContain('1 h')
    expect(texts).not.toContain('Find invoices')
    await ui.unmount()
  }
})

test('shows the list alone when osascript is missing, without an error', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on, { list: [one('a', 'needs_input', 2)] })

  await $.command.run(COMMAND)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  expect(texts).toEqual(['1 session needs you', 'Needs you (1)', 'Title a', 'a-repo · 2 min'])
  await ui.unmount()
})

test('shows the collected sessions when the list fails', async ($, on) => {
  mock.clock(on, { now: NOW })
  const { opened } = engine(on, { collected: [collected('local_a', 'working')] })

  await $.command.run(COMMAND)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  expect(texts).toEqual([
    '1 agent working', 'in 1 session', "Cloud sessions can't be read right now.",
    'Working (1)', 'Collected local_a', 'web-shop · now',
  ])
  await ui.press({ key: 'local_a' })
  expect(opened).toEqual([['open', 'claude://claude.ai/epitaxy/local_a']])
  await ui.unmount()
})

test('refuses a path from the list, and a link or a relative path from the collector', async ($, on) => {
  mock.clock(on, { now: NOW })
  const { opened, toasts } = engine(on, {
    list: [
      { ...one('local_a', 'working', 0), link: '/Applications/Calculator.app' },
      { ...one('local_b', 'working', 0), link: 'claude://claude.ai.example.com/' },
    ],
    collected: [
      collected('local_a', 'working', { opens: '/Applications/Calculator.app' }),
      ...['https://example.com/', '-a', 'local_a/../../x', 'file:///etc/hosts'].map((opens, i) => collected(`c${i}`, 'working', { opens })),
    ],
  })

  await $.command.run(COMMAND)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect((await ui.findAll({ type: 'Button' })).length).toBe(2)
  await ui.press({ key: 'local_a' })
  await ui.press({ key: 'local_b' })
  expect(opened).toEqual([])
  expect(toasts.length).toBe(2)
  await ui.unmount()
})

test('runs neither source while hidden, and each at most every 15 seconds', async ($, on) => {
  const clock = mock.clock(on, { now: NOW })
  const seen = engine(on, { list: [], collected: [] })
  seen.isShown = false

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await clock.advance(60_000)
  expect([seen.lists, seen.collects.length]).toEqual([0, 0])

  seen.isShown = true
  await clock.advance(5_000)
  expect([seen.lists, seen.collects.length]).toEqual([1, 1])
  await clock.advance(10_000)
  expect([seen.lists, seen.collects.length]).toEqual([1, 1])
  await clock.advance(5_000)
  expect([seen.lists, seen.collects.length]).toEqual([2, 2])
})

test('never reads twice at once: who asks meanwhile waits for the same read', async ($, on) => {
  mock.clock(on, { now: NOW })
  const seen = engine(on, { list: [one('a', 'working', 0)], collected: [], surface: 'terminal' })

  const answers = await Promise.all([$.command.run(COMMAND), $.command.run(COMMAND)])
  expect(seen.lists).toBe(1)
  expect(answers[0]?.text).toMatch(/^1 agent working/)
  expect(answers[1]?.text).toBe(answers[0]?.text)
})

test('answers with the overview as text in a terminal', async ($, on) => {
  mock.clock(on, { now: NOW })
  const seen = engine(on, {
    surface: 'terminal',
    collected: [
      collected('local_a', 'needs', { title: 'Fix login', at: NOW - 120_000, question: 'Keep old links?' }),
      collected('7.json', 'working', { title: 'Add export', startedAt: NOW - 34 * 60_000, doing: 'Running the tests', agents: [agent('1', 'Build the button', 6)] }),
    ],
  })

  const answer = await $.command.run(COMMAND)
  expect(answer.text).toBe([
    '2 agents working',
    'in 1 session · 1 needs you',
    '',
    'Needs you',
    '- Fix login (web-shop, 2 min): Keep old links?',
    '',
    'Working',
    '- Add export (web-shop, 34 min): Running the tests',
    '  - Build the button (builder, 6 min): Editing export.ts',
  ].join('\n'))
  expect(seen.panes).toBe(0)
})

test('says in a terminal when nothing could be read', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on, { surface: 'terminal' })
  expect((await $.command.run(COMMAND)).text).toBe("Couldn't read your sessions: no such server")
})
