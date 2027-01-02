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
const agent = (id: string, title: string, minutes: number, isWorking = true, fields: object = {}) => ({
  id, title, type: 'builder', doing: 'Editing export.ts', startedAt: NOW - minutes * 60_000, at: NOW, isWorking,
  ...fields,
})
const MIN = 60_000

const ran = (stdout = '', exitCode = 0) => ({
  value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
})

const LIMITS = '/Users/x/Library/Application Support/Claude Sessions/limits.json'

// Stands for the engine. A source left out fails: the tool isn't there, or osascript isn't.
const engine = (on: On, sources: { list?: object[]; collected?: object[]; surface?: 'desktop' | 'terminal'; home?: string; limits?: string }) => {
  const files: Record<string, string> = sources.limits === undefined ? {} : { [LIMITS]: sources.limits }
  const seen = {
    files, opened: [] as string[][], collects: [] as string[], lists: 0, panes: 0, toasts: [] as string[], isShown: true }
  on('env.get', () => ({ value: sources.home ?? '/Users/x' }))
  on('fs.read', (_, e) => {
    const text = files[e.path]
    if (text === undefined) throw new Error('ENOENT')
    return { value: text }
  })
  on('fs.exists', (_, e) => ({ value: files[e.path] !== undefined }))
  on('fs.write', (_, e) => {
    files[e.path] = e.text
    return { value: undefined }
  })
  on('session.measure', (_, e) => ({ changed: e.changed }))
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
    one('old', 'idle', 61),
    one('done', 'unread', 59),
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
    'Needs you (1)', 'Title ask', 'ask-repo · 2 days ago', 'Waiting for your reply',
    'Working (1)', 'Title busy', 'busy-repo · just started',
    'Finished in the last hour (1)', 'Title done', 'done-repo · 59 min ago',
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
  expect(await ui.find({ type: 'Text', text: /a-repo · 1 min ago · failed/ })).toBeDefined()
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
    list: [one('local_a', 'working', 3), one('local_b', 'idle', 61), one('local_c', 'idle', 61)],
    collected: [
      collected('local_a', 'working', {
        startedAt: NOW - 34 * 60_000, doing: 'Waiting for its agents', branch: 'csv-export', model: 'Opus 5.6', contextTokens: 153_700,
      }),
      collected('local_b', 'background', { at: NOW - 48 * 60_000, branch: 'start-page', model: 'Opus 5.6' }),
      collected('812.json', 'needs', { opens: '/Applications/Terminal.app', where: 'Terminal', question: 'Keep old\u001b[2J\nlinks?' }),
      collected('tmux.json', 'finished', { opens: '' }),
    ],
  })

  await $.command.run(COMMAND)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  expect(texts).toEqual([
    '1 agent working', 'in 1 session · 1 needs you',
    'Needs you (1)', 'Collected 812.json', 'web-shop · just now', 'Terminal', 'Keep old [2J links?',
    'Working (1)', 'Title local_a', 'local_a-repo · 34 min', 'csv-export · Opus 5.6', 'Waiting for its agents',
    'Still running in the background (1)', 'Title local_b', 'local_b-repo · 48 min',
    'Finished in the last hour (1)', 'Collected tmux.json', 'web-shop · just now',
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
    list: [one('local_a', 'working', 0), one('local_b', 'idle', 61)],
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
      'Build the button', 'Editing export.ts', '6 min',
      'Write tests', 'Editing export.ts', '4 min', '1 agent done',
    ])
    expect(texts).toContain('Review the format')
    expect(texts).toContain('1 h 15 min')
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
  expect(texts).toEqual(['1 session needs you', 'Needs you (1)', 'Title a', 'a-repo · 2 min ago', 'Waiting for your reply'])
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
    'Working (1)', 'Collected local_a', 'web-shop · just started',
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
    '- Fix login (web-shop, 2 min ago): Keep old links?',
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

// What the panel shows as [text, color], the color '' when it has none.
const shown = async (ui: { findAll: (query: { type: string }) => Promise<{ text: string; props: Record<string, unknown> }[]> }) =>
  (await ui.findAll({ type: 'Text' })).map(t => [t.text, typeof t.props.color === 'string' ? t.props.color : ''])

test('puts first who holds the most agents up, then who waits longest', async ($, on) => {
  mock.clock(on, { now: NOW })
  on('command.run', { command: 'probe' }, () => ({ text: 'x', isTextDisplayOnly: true as const }))
  engine(on, {
    surface: 'terminal',
    list: [one('listed', 'needs_input', 20)],
    collected: [
      collected('short', 'needs', { title: 'Short', at: NOW - 10 * MIN, question: 'Ship it?' }),
      collected('long', 'needs', { title: 'Long', at: NOW - 50 * MIN, agents: [agent('1', 'Done one', 55, false)] }),
      collected('one', 'needs', { title: 'Holds one', at: NOW - 30 * MIN, agents: [agent('2', 'A', 3)] }),
      collected('two', 'needs', { title: 'Holds two', at: NOW - 2 * MIN, agents: [agent('3', 'B', 3), agent('4', 'C', 3), agent('5', 'D', 9, false)] }),
      collected('busy', 'working', { title: 'Busy', at: NOW, startedAt: NOW - 40 * MIN }),
      collected('late', 'working', { title: 'Late', at: NOW }),
    ],
  })

  const answer = await $.command.run(COMMAND)
  // It quotes other sessions, so it is not for Claude in this one. Claude Code 2.1.299 drops that mark from any answer.
  const probe = await $.command.run({ ...COMMAND, command: 'probe' })
  expect(answer.isTextDisplayOnly).toBe(probe.isTextDisplayOnly)
  expect((answer.text ?? '').split('\n').filter(line => line.startsWith('- '))).toEqual([
    '- Holds two (web-shop, 2 min ago): Waiting for your reply',
    '- Holds one (web-shop, 30 min ago): Waiting for your reply',
    '- Long (web-shop, 50 min ago): Waiting for your reply',
    '- Title listed (listed-repo, 20 min ago): Waiting for your reply',
    '- Short (web-shop, 10 min ago): Ship it?',
    '- Late (web-shop, just started)',
    '- Busy (web-shop, 40 min)',
  ])

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  const titles = ['Holds two', 'Holds one', 'Long', 'Title listed', 'Short', 'Late', 'Busy']
  expect(texts.filter(text => titles.includes(text))).toEqual(titles)
  expect(texts.filter(text => text === 'Waiting for your reply').length).toBe(4)
  await ui.unmount()
})

test('says in the warning color what goes wrong, in place of what it does', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on, {
    collected: [
      collected('local_a', 'working', {
        doing: 'Running the tests', trouble: 'The last 3 steps failed\u001b[2J',
        agents: [agent('1', 'Build the button', 6, true, { trouble: 'The last 3 steps failed' }), agent('2', 'Write tests', 4)],
      }),
      collected('local_b', 'working', { doing: 'Editing csv.ts', at: NOW - MIN }),
    ],
  })

  await $.command.run(COMMAND)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const all = await shown(ui)
  expect(all.slice(all.findIndex(([text]) => text === 'Working (2)'))).toEqual([
    ['Working (2)', 'claude'],
    ['Collected local_a', ''], ['web-shop · just started', ''], ['The last 3 steps failed [2J', 'warning'],
    ['Build the button', ''], ['The last 3 steps failed', 'warning'], ['6 min', ''],
    ['Write tests', ''], ['Editing export.ts', ''], ['4 min', ''],
    ['Collected local_b', ''], ['web-shop · just started', ''], ['Editing csv.ts', 'claude'],
  ])
  await ui.unmount()
})

test('says for how long one at work has been quiet, but not of a session whose agents work', async ($, on) => {
  mock.clock(on, { now: NOW })
  const old = { lastAt: NOW - 9 * MIN, startedAt: NOW - 34 * MIN }
  engine(on, {
    collected: [
      collected('local_a', 'working', { ...old, at: NOW, doing: 'Running the tests' }),
      collected('local_b', 'working', {
        ...old, at: NOW - MIN, doing: 'Waiting for its agents',
        agents: [agent('1', 'Build the button', 12, true, { at: NOW - 7 * MIN }), agent('2', 'Write tests', 8, true, { at: NOW - 5 * MIN })],
      }),
      collected('local_c', 'working', { ...old, at: NOW - 2 * MIN, lastAt: NOW - 5 * MIN, agents: [agent('3', 'Find invoices', 20, false, { at: NOW - 19 * MIN })] }),
      collected('local_d', 'background', { ...old, at: NOW - 3 * MIN }),
      collected('local_e', 'needs', { ...old, at: NOW - 4 * MIN, question: 'Ship it?' }),
    ],
  })

  await $.command.run(COMMAND)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const all = await shown(ui)
  expect(all.slice(all.findIndex(([text]) => text === 'Working (3)') + 1, all.findIndex(([text]) => /^Still running/.test(text ?? '')))).toEqual([
    ['Collected local_a', ''], ['web-shop ·', ''], ['quiet 9 min', 'warning'], ['Running the tests', 'claude'],
    ['Collected local_b', ''], ['web-shop · 34 min', ''], ['Waiting for its agents', 'claude'],
    ['Build the button', ''], ['Editing export.ts', ''], ['quiet 7 min', 'warning'],
    ['Write tests', ''], ['Editing export.ts', ''], ['8 min', ''],
    ['Collected local_c', ''], ['web-shop · 34 min', ''], ['1 agent done', ''],
  ])
  expect(all.filter(([text]) => /quiet/.test(text ?? '')).length).toBe(2)
  await ui.unmount()
})

test('shows five agents of many, a warned one among them, and counts the rest', async ($, on) => {
  mock.clock(on, { now: NOW })
  const agents = [
    ...[1, 2, 3, 4, 5, 6].map(n => agent(`${n}`, `Agent ${n}`, n)),
    agent('7', 'Agent 7', 7, true, { trouble: 'The last 3 steps failed' }),
    agent('8', 'Agent 8', 8, false),
    agent('9', 'Agent 9', 9, false),
  ]
  engine(on, {
    collected: [
      collected('local_a', 'working', { agents }),
      collected('local_b', 'working', { at: NOW - MIN, agents: agents.slice(0, 5) }),
    ],
  })

  await $.command.run(COMMAND)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  expect(texts.slice(0, 2)).toEqual(['14 agents working', 'in 2 sessions'])
  expect(texts.filter(text => /^Agent \d$|more agent|done$/.test(text))).toEqual([
    'Agent 7', 'Agent 6', 'Agent 5', 'Agent 4', 'Agent 3', '2 more agents', '2 agents done',
    'Agent 5', 'Agent 4', 'Agent 3', 'Agent 2', 'Agent 1',
  ])
  await ui.unmount()
})

test('shows the last thing a finished session said, in one line', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on, {
    list: [one('local_b', 'idle', 59)],
    collected: [
      collected('local_a', 'finished', { at: NOW - 6 * MIN, said: 'The docs are updated.\nTwo pages changed.', branch: 'docs', model: 'Opus 5.6' }),
      collected('local_b', 'finished', { at: NOW - 59 * MIN }),
      collected('local_c', 'working', { at: NOW, said: 'I will run the tests now.' }),
    ],
  })

  await $.command.run(COMMAND)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  expect(texts.slice(2)).toEqual([
    'Working (1)', 'Collected local_c', 'web-shop · just started',
    'Finished in the last hour (2)',
    'Collected local_a', 'web-shop · 6 min ago', 'The docs are updated. Two pages changed.',
    'Title local_b', 'local_b-repo · 59 min ago',
  ])
  const said = await ui.find({ type: 'Text', text: /docs are updated/ })
  expect(said?.props.wrap).toBe('truncate-end')
  await ui.unmount()
})

test('gives the same warnings, cut and last words in a terminal', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on, {
    surface: 'terminal',
    collected: [
      collected('a', 'working', { title: 'Add export', doing: 'Running the tests', trouble: 'The last 3 steps failed', lastAt: NOW - 9 * MIN }),
      collected('b', 'working', {
        title: 'Migrate', at: NOW - MIN, startedAt: NOW - 52 * MIN, lastAt: NOW - 9 * MIN, doing: 'Waiting for its agents',
        agents: [
          ...[1, 2, 3, 4, 5].map(n => agent(`${n}`, `Agent ${n}`, n)),
          agent('6', 'Agent 6', 12, true, { at: NOW - 7 * MIN, trouble: 'The last 3 steps failed' }),
        ],
      }),
      collected('c', 'finished', { title: 'Update the docs', at: NOW - 6 * MIN, said: 'The docs are updated.' }),
    ],
  })

  expect((await $.command.run(COMMAND)).text).toBe([
    '8 agents working',
    'in 2 sessions',
    '',
    'Working',
    '- Add export (web-shop, quiet 9 min): The last 3 steps failed',
    '- Migrate (web-shop, 52 min): Waiting for its agents',
    '  - Agent 6 (builder, quiet 7 min): The last 3 steps failed',
    '  - Agent 5 (builder, 5 min): Editing export.ts',
    '  - Agent 4 (builder, 4 min): Editing export.ts',
    '  - Agent 3 (builder, 3 min): Editing export.ts',
    '  - Agent 2 (builder, 2 min): Editing export.ts',
    '  - 1 more agent',
    '',
    'Finished in the last hour',
    '- Update the docs (web-shop, 6 min ago): The docs are updated.',
  ].join('\n'))
})

test('says the minutes past the hour of how long one works or is quiet, as the menu bar page does', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on, {
    list: [],
    collected: [
      collected('local_a', 'working', { startedAt: NOW - 125 * MIN, lastAt: NOW - 65 * MIN }),
      collected('local_b', 'working', {
        startedAt: NOW - 130 * MIN, lastAt: NOW - 65 * MIN, agents: [agent('1', 'Build the button', 61)],
      }),
      collected('local_c', 'needs', { at: NOW - 65 * MIN, question: 'Ship it?' }),
    ],
  })

  await $.command.run(COMMAND)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  expect(texts.filter(text => / h\b/.test(text))).toEqual(['web-shop · 1 h ago', 'quiet 1 h 5 min', 'web-shop · 2 h 10 min', '1 h 1 min'])
  await ui.unmount()
})

test('lists the working sessions by when they started, the latest first', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on, {
    list: [],
    collected: [
      collected('local_a', 'working', { startedAt: NOW - 30 * MIN, at: NOW }),
      collected('local_b', 'working', { startedAt: NOW - 2 * MIN, at: NOW - MIN }),
      collected('local_c', 'working', { startedAt: 0, at: NOW - 10 * MIN }),
    ],
  })

  await $.command.run(COMMAND)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  expect(texts.filter(text => /^Collected/.test(text))).toEqual(['Collected local_b', 'Collected local_c', 'Collected local_a'])
  await ui.unmount()
})

test('shows what you asked of a session, in one line under its details', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on, {
    list: [],
    collected: [
      collected('local_a', 'working', { asked: 'Add a CSV export\nto the orders page', branch: 'export', doing: 'Editing csv.ts' }),
      collected('local_b', 'finished', { at: NOW - 6 * MIN }),
    ],
  })

  await $.command.run(COMMAND)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  expect(texts.slice(2)).toEqual([
    'Working (1)', 'Collected local_a', 'web-shop · just started', 'export', 'You asked: Add a CSV export to the orders page', 'Editing csv.ts',
    'Finished in the last hour (1)', 'Collected local_b', 'web-shop · 6 min ago',
  ])
  const asked = await ui.find({ type: 'Text', text: /^You asked/ })
  expect(asked?.props.wrap).toBe('truncate-end')
  await ui.unmount()
})

test('says in a terminal what you asked, the agents in the order they started, and times in the words of the menu bar page', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on, {
    surface: 'terminal',
    collected: [
      collected('local_a', 'needs', { title: 'Fix login', at: NOW - 25 * 60 * MIN }),
      collected('local_b', 'working', {
        title: 'Add export', startedAt: NOW - 20_000, asked: 'Add a CSV export\nto the orders page', doing: 'Editing csv.ts',
        agents: [agent('1', 'Late', 2), agent('2', 'Early', 8)],
      }),
      collected('local_c', 'finished', { title: 'Update the docs', at: NOW - 20_000 }),
    ],
  })

  const answer = await $.command.run(COMMAND)
  expect((answer.text ?? '').split('\n').filter(line => /^ *(-|You)/.test(line))).toEqual([
    '- Fix login (web-shop, 1 day ago): Waiting for your reply',
    '- Add export (web-shop, just started): Editing csv.ts',
    '  You asked: Add a CSV export to the orders page',
    '  - Early (builder, 8 min): Editing export.ts',
    '  - Late (builder, 2 min): Editing export.ts',
    '- Update the docs (web-shop, just now)',
  ])
})

const measured = (...rateLimits: { kind: string; percentUsed: number; resetsAt?: string }[]) =>
  ({ context: { window: 200_000 }, rateLimits, changed: ['rateLimits' as const] })
const inMin = (minutes: number) => new Date(NOW + minutes * MIN).toISOString()

test('writes the limits that Claude Code tells of for all sessions, and keeps what an answer leaves out', async ($, on) => {
  mock.clock(on, { now: NOW })
  const seen = engine(on, { limits: 'half {' })

  await $.session.measure(measured({ kind: 'five_hour', percentUsed: 41.6, resetsAt: inMin(130) }, { kind: 'spend_limit', percentUsed: 9 }))
  await $.session.measure(measured({ kind: 'seven_day', percentUsed: 83, resetsAt: inMin(3000) }))
  const limits = JSON.parse(seen.files[LIMITS] ?? '')
  expect(limits).toEqual({
    five_hour: { percent: 41.6, resetsAt: NOW + 130 * MIN, at: NOW },
    seven_day: { percent: 83, resetsAt: NOW + 3000 * MIN, at: NOW },
  })
  await $.session.measure(measured())
  expect(JSON.parse(seen.files[LIMITS] ?? '')).toEqual(limits)
})

test('writes an empty file when there are no limits, so that nobody waits for them', async ($, on) => {
  mock.clock(on, { now: NOW })
  const seen = engine(on, {})
  await $.session.measure(measured())
  expect(seen.files[LIMITS]).toBe('{}')
})

test('writes no file where there is no Mac to read it', async ($, on) => {
  mock.clock(on, { now: NOW })
  const seen = engine(on, { home: '/home/x' })
  await $.session.measure(measured({ kind: 'five_hour', percentUsed: 41 }))
  expect(seen.files).toEqual({})
})

test('shows how much of the limits is used, in the panel and in a terminal', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on, {
    list: [],
    collected: [],
    limits: JSON.stringify({ five_hour: { percent: 41.6, resetsAt: NOW + 130 * MIN, at: NOW }, seven_day: { percent: 83, resetsAt: NOW + 3000 * MIN, at: NOW } }),
  })
  await $.command.run(COMMAND)
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => [t.text, t.props.color ?? ''])
  expect(texts.slice(2)).toEqual([
    ['Session limit', ''], ['42% used · resets in 2 h 10 min', ''],
    ['Weekly limit', ''], ['83% used · resets in 2 days', 'warning'],
  ])
  await ui.unmount()
})

test('says in a terminal that a limit was reset, and leaves out what it cannot read', async ($, on) => {
  mock.clock(on, { now: NOW })
  engine(on, { surface: 'terminal', collected: [], limits: JSON.stringify({ five_hour: { percent: 90, resetsAt: NOW - MIN, at: 1 }, seven_day: 'x' }) })
  const answer = await $.command.run(COMMAND)
  expect(answer.text).toBe('All quiet\nNothing is running, and nothing needs you.\n\nSession limit: was reset')
})
