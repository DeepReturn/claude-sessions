// What the overview shows of each session. All names and texts here are made up.
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { fakeMac, LIVE, PROJECTS } = require('./fake-mac')

const NOW = Date.parse('2026-12-31T10:00:00Z')
const MIN = 60_000
const time = ago => new Date(NOW - ago).toISOString()

let count = 0
const use = (name, input = {}, more = {}) => ({
  type: 'assistant', gitBranch: 'main',
  message: { id: 'msg_' + ++count, model: 'claude-opus-5-6', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: more.call || 'call_' + count, name, input }], usage: more.usage },
  ...(more.ago === undefined ? {} : { timestamp: time(more.ago) }),
})
const text = (words, reason = 'end_turn', more = {}) => ({ type: 'assistant', message: { id: 'msg_' + ++count, model: 'claude-opus-5-6', stop_reason: reason, content: [{ type: 'text', text: words }] }, ...more })
const result = (call, more = {}) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call, content: 'ok', ...more.block }] }, ...more.row })
const prompt = (words, more = {}) => ({ type: 'user', message: { role: 'user', content: words }, ...more })

// The one session of a Mac with one session.
const one = (fields, rows, prepare = () => {}) => {
  const mac = fakeMac(NOW)
  mac.live(1, { status: 'busy', ...fields })
  if (rows) mac.transcript('cli-1', rows)
  prepare(mac)
  const all = mac.collect()
  assert.equal(all.length, 1)
  return all[0]
}
// The agents of a session, one of which has these rows.
const agentsOf = (rows, { at = NOW, main = [use('Agent')], fields, meta = { agentType: 'builder', description: 'Build the button', toolUseId: 'call_agent' } } = {}) =>
  one(fields, main, mac => {
    mac.transcript('cli-1', rows, { agent: 'a1', at })
    if (meta) mac.meta('cli-1', 'a1', meta)
  }).agents

test('says in a few plain words what a session does', () => {
  const cases = [
    ['Bash', { command: 'x', description: 'Run the tests' }, 'Run the tests'],
    ['Bash', { command: 'secret --token' }, 'Running a command'],
    ['Edit', { file_path: '/Users/x/projects/shop/csv.ts' }, 'Editing csv.ts'],
    ['Write', { file_path: '/Users/x/new.md' }, 'Editing new.md'],
    ['Write', {}, 'Editing a file'],
    ['Read', { file_path: 'notes.txt' }, 'Reading notes.txt'],
    ['Grep', { pattern: 'x' }, 'Searching the code'],
    ['Glob', { pattern: 'x' }, 'Searching the code'],
    ['WebSearch', { query: 'x' }, 'Searching the web'],
    ['WebFetch', { url: 'x' }, 'Searching the web'],
    ['Agent', {}, 'Starting an agent'],
    ['Task', {}, 'Starting an agent'],
    ['TodoWrite', {}, 'Planning'],
    ['TaskUpdate', {}, 'Planning'],
    ['ExitPlanMode', {}, 'Showing its plan'],
    ['mcp__claude_ai_Made_Up_Mail__send', {}, 'Using Made Up Mail'],
    ['mcp__weather-maps__look', {}, 'Using Weather maps'],
    ['mcp__01234567-89ab-cdef-0123-456789abcdef__go', {}, 'Using a connector'],
    ['ToolSearch', {}, 'Using tool search'],
  ]
  for (const [name, input, doing] of cases) assert.equal(one({}, [use(name, input)]).doing, doing)
  assert.equal(one({}, [use('Read', { file_path: 'a' }), prompt('And now this')]).doing, 'Thinking')
  assert.equal(one({}, [use('Read', { file_path: 'a' })], mac => mac.live(1, { status: 'idle' })).doing, '')
  assert.equal(one({}).doing, '')
})

test('makes one short line of any text, without characters that turn its direction', () => {
  assert.equal(one({}, [use('Bash', { description: 'Run\n  the\u202e\x1b tests ' })]).doing, 'Run the tests')
  const long = one({}, [use('Bash', { description: '\u{1F600}'.repeat(200) })]).doing
  assert.equal([...long].length, 80)
  assert.match(long, /^(\u{1F600}){79}…$/u)
  assert.equal(one({}, [use('Bash', { description: { odd: 1 } })]).doing, 'Running a command')
})

test('says that a session waits for its agents only while they work', () => {
  const rows = [use('Agent')]
  const withAgent = last => one({}, rows, mac => mac.transcript('cli-1', [last], { agent: 'a1' })).doing
  assert.equal(withAgent(use('Read')), 'Waiting for its agents')
  assert.equal(withAgent(text('Done')), 'Starting an agent')
})

test('shows what a session asks', () => {
  const waiting = { status: 'waiting' }
  const ask = use('AskUserQuestion', { questions: [{ question: 'Which colour\nshould it be?' }, { question: 'And the size?' }] })
  assert.equal(one(waiting, [ask]).question, 'Which colour should it be?')
  assert.equal(one(waiting, [use('Bash', { description: 'Delete the build folder' })]).question, 'Wants to delete the build folder')
  assert.equal(one(waiting, [use('Bash', { description: 'URL check' })]).question, 'Wants to URL check')
  assert.equal(one(waiting, [use('Bash', {})]).question, 'Wants to run a command')
  assert.equal(one(waiting, [use('Edit', { file_path: '/a/csv.ts' })]).question, 'Wants to edit csv.ts')
  assert.equal(one(waiting, [use('ExitPlanMode')]).question, 'Wants to show its plan')
  assert.equal(one(waiting, [use('mcp__calendar__add')]).question, 'Wants to use Calendar')
  assert.equal(one(waiting, [use('AskUserQuestion', { questions: 'odd' })]).question, 'Wants to ask you')
  // Answered, nothing open, or not waiting.
  assert.equal(one(waiting, [use('Edit', {}, { call: 'c1' }), result('c1')]).question, '')
  assert.equal(one(waiting, [use('Edit'), text('All done')]).question, '')
  assert.equal(one({}, [ask]).question, '')
  assert.equal(one(waiting).question, '')
})

test('of tools that were called together, asks about the one that is still open', () => {
  const [a, b, c] = ['a', 'b', 'c'].map(call => use('Edit', { file_path: call + '.ts' }, { call }))
  for (const row of [b, c]) row.message.id = a.message.id
  assert.equal(one({ status: 'waiting' }, [a, b, c, result('a')]).question, 'Wants to edit b.ts')
})

test('a question from an agent is not mistaken for the start of that agent', () => {
  const session = one({ status: 'waiting' }, [use('Agent')], mac => mac.transcript('cli-1', [use('Bash')], { agent: 'a1' }))
  assert.equal(session.question, '')
})

test('a question from the desktop app comes with the details of its session', () => {
  const mac = fakeMac(NOW)
  mac.save('local_1', { standingAsk: { question: 'Which one?' }, lastActivityAt: NOW - 60 * MIN })
  mac.live(1, { status: 'idle', hostSessionId: 'local_1', statusUpdatedAt: NOW - 60 * MIN, startedAt: NOW - 90 * MIN })
  mac.transcript('cli-1', [text('Which one?')])
  const [session] = mac.collect()
  assert.deepEqual([session.group, session.key, session.question, session.model, session.startedAt, session.at],
    ['needs', 'local_1', 'Which one?', 'Opus 5.6', NOW - 90 * MIN, NOW - 60 * MIN])
})

test('writes the name of a model as people say it', () => {
  const mac = fakeMac(NOW)
  const names = {
    'claude-opus-5-6': 'Opus 5.6', 'claude-opus-5-6[1m]': 'Opus 5.6', 'claude-sonnet-4-20250514': 'Sonnet 4',
    'claude-haiku-4-5-20251001': 'Haiku 4.5', 'claude-3-5-sonnet-20241022': 'Sonnet 3.5', 'claude-3-opus-latest': 'Opus 3',
    'us.anthropic.claude-opus-4-1-20250805-v1:0': 'Opus 4.1', 'claude-opus-4-1@20250805': 'Opus 4.1',
    '<synthetic>': '', 'gpt-9': '', 'claude-': '', 'claude-next': '', '': '',
  }
  for (const [id, name] of Object.entries(names)) assert.equal(mac.modelName(id), name, id)
  assert.equal(mac.modelName(undefined), '')
})

test('shows the model, the size of the context and the branch of the last answer', () => {
  const usage = { input_tokens: 2, cache_creation_input_tokens: 300, cache_read_input_tokens: 40_000, output_tokens: 999 }
  const failed = { type: 'assistant', message: { id: 'e', model: '<synthetic>', stop_reason: 'stop_sequence', content: [], usage: { input_tokens: 0 } } }
  const ofAgent = { ...use('Read', {}, { usage: { input_tokens: 7 } }), isSidechain: true }
  const session = one({}, [use('Read', {}, { usage: { input_tokens: 5 } }), { ...use('Read', {}, { usage }), gitBranch: 'csv-export' }, failed, ofAgent])
  assert.deepEqual([session.model, session.contextTokens, session.branch], ['Opus 5.6', 40_302, 'csv-export'])
  assert.equal(one({}, [{ ...use('Read'), gitBranch: 'HEAD' }]).branch, '')
})

test('a turn began with the last prompt, and not with a tool result or a note from Claude Code', () => {
  const rows = [
    prompt('First', { timestamp: time(50 * MIN) }),
    prompt([{ type: 'text', text: 'Second' }], { timestamp: time(20 * MIN) }),
    use('Read', {}, { call: 'c1' }), result('c1'),
    prompt('<local-command-stdout>x</local-command-stdout>'), prompt('A reminder', { isMeta: true }), prompt('In short', { isCompactSummary: true }),
  ]
  const fields = { startedAt: NOW - 90 * MIN }
  assert.equal(one(fields, rows).startedAt, NOW - 20 * MIN)
  assert.equal(one({ ...fields, status: 'waiting' }, rows).startedAt, NOW - 20 * MIN)
  assert.equal(one({ ...fields, status: 'idle' }, rows).startedAt, NOW - 90 * MIN)
  assert.equal(one(fields, [use('Read')]).startedAt, NOW - 90 * MIN)
  assert.equal(one(fields).startedAt, NOW - 90 * MIN)
})

test('names the app a session runs in', () => {
  const app = mac => { mac.ps = 'P 1 1'; mac.apps = { 1: { path: '/x', policy: 1 }, 7: { path: '/Applications/Made Up Editor.app', policy: 0 } } }
  assert.equal(one({ hostSessionId: 'local_1' }).where, 'Claude app')
  assert.equal(one({}, null, app).where, '')
  const mac = fakeMac(NOW)
  mac.live(8, { status: 'busy' })
  app(mac)
  mac.ps = 'P 8 7'
  assert.equal(mac.collect()[0].where, 'Made Up Editor')
})

test('lists the commands in the background, without those that are waited for', () => {
  const ps = mac => { mac.ps = ['C 1 30:00', 'C 1 00:10'].join('\r') }
  const at = [NOW - 30 * MIN, NOW - 10_000].map(startedAt => ({ startedAt }))
  const idle = { status: 'idle', statusUpdatedAt: NOW - 20 * MIN }
  assert.deepEqual(one(idle, [text('Done')], ps).commands, at)
  assert.deepEqual(one({}, [use('Bash')], ps).commands, at.slice(0, 1))
  assert.deepEqual(one({}, [use('Bash', {}, { call: 'c1' }), result('c1')], ps).commands, at)
  const session = one(idle, [text('Done')], mac => { ps(mac); mac.transcript('cli-1', [use('Bash')], { agent: 'a1' }) })
  assert.deepEqual([session.group, session.commands], ['background', at.slice(0, 1)])
})

test('shows what each agent is for and does', () => {
  const rows = [prompt('Build it', { timestamp: time(6 * MIN) }), use('Edit', { file_path: '/a/Button.tsx' }, { ago: MIN })]
  assert.deepEqual(agentsOf(rows), [{ id: 'a1', title: 'Build the button', type: 'builder', doing: 'Editing Button.tsx', startedAt: NOW - 6 * MIN, at: NOW - MIN, isWorking: true, said: '', trouble: '' }])
  assert.deepEqual(agentsOf(rows, { meta: null }).map(one => [one.title, one.type]), [['Agent', '']])
  assert.equal(agentsOf([use('Agent')])[0].doing, 'Waiting for its agents')
})

test('an agent with a long transcript began when its file was made', () => {
  const [agent] = one({}, [use('Agent')], mac => {
    const path = mac.transcript('cli-1', [prompt('Build it'), text('x'.repeat(300 * 1024), 'tool_use'), use('Read')], { agent: 'a1' })
    mac.files[path].madeAt = (NOW - 40 * MIN) / 1000
  }).agents
  assert.equal(agent.startedAt, NOW - 40 * MIN)
})

test('an agent that waits for a long command works, for up to two hours', () => {
  const silent = (ago, rows) => agentsOf(rows, { at: NOW - ago }).map(one => one.isWorking)
  assert.deepEqual(silent(45 * MIN, [use('Bash')]), [true])
  assert.deepEqual(silent(121 * MIN, [use('Bash')]), [])
  // Between two steps it is silent for minutes at most.
  const between = [use('Bash', {}, { call: 'c1' }), result('c1')]
  assert.deepEqual(silent(9 * MIN, between), [true])
  assert.deepEqual(silent(11 * MIN, between), [])
})

test('an agent that gave its last answer has ended, and is shown for ten minutes', () => {
  const answer = [use('Read'), text('Here it is')]
  const [agent] = agentsOf(answer, { at: NOW - 9 * MIN })
  assert.deepEqual([agent.isWorking, agent.doing, agent.at], [false, '', NOW - 9 * MIN])
  assert.deepEqual(agentsOf(answer, { at: NOW - 11 * MIN }), [])
  const working = rows => agentsOf(rows)[0].isWorking
  assert.equal(working([use('SubagentHandback', {}, { call: 'c1' }), result('c1')]), false)
  assert.equal(working([use('SubagentHandback', {}, { call: 'c1' }), result('c1', { block: { is_error: true } })]), true)
  assert.equal(working([text('I will look', 'tool_use')]), true)
  // It was told to go on.
  assert.equal(working([text('Done'), prompt('Also do this')]), true)
  assert.equal(working([text('Done'), prompt('A hook objects', { isMeta: true })]), true)
})

test('an agent that was stopped does not work', () => {
  const working = (rows, options) => agentsOf(rows, options).map(one => one.isWorking)
  const at = NOW - 2 * MIN
  const open = { at }
  const notice = (status, more) => `<task-notification>\n<task-id>a1</task-id>\n<status>${status}</status>\n</task-notification>`
  const queued = status => ({ type: 'queue-operation', operation: 'enqueue', content: notice(status) })
  assert.deepEqual(working([use('Bash')], open), [true])
  assert.deepEqual(working([use('Bash'), prompt('[Request interrupted by user for tool use]')], open), [false])
  const call = use('Agent', {}, { call: 'call_agent' })
  // The session it belongs to got its result, or a notice.
  const ends = [
    [call, result('call_agent', { block: { is_error: true } })],
    [call, result('call_agent', { row: { toolUseResult: { status: 'completed' } } })],
    [queued('killed')],
    [{ type: 'attachment', attachment: { prompt: notice('failed') } }],
    [prompt(notice('completed'), { origin: { kind: 'task-notification' } })],
  ]
  for (const main of ends) assert.deepEqual(working([use('Bash')], { ...open, main }), [false])
  const goesOn = [
    [call, result('call_agent', { row: { toolUseResult: { status: 'async_launched', agentId: 'a1' } } })],
    [queued('running')],
    [prompt(notice('completed'))], // typed by the person, or read from a file
  ]
  for (const main of goesOn) assert.deepEqual(working([use('Bash')], { ...open, main }), [true])
  // It was continued after it had ended.
  const before = { ...queued('completed'), timestamp: time(5 * MIN) }
  assert.deepEqual(working([use('Bash')], { ...open, main: [before] }), [true])
})

test('an agent from before the session was resumed does not work, nor one whose session has ended', () => {
  assert.deepEqual(agentsOf([use('Bash')], { at: NOW - 30 * MIN, fields: { startedAt: NOW - 20 * MIN } }), [])
  const mac = fakeMac(NOW)
  mac.live(1, { status: 'busy' })
  mac.transcript('cli-1', [use('Bash')], { agent: 'a1' })
  mac.running.delete(1)
  assert.deepEqual(mac.collect(), [])
})

test('an ended turn with an agent in a long command is background work, and one with ended agents is not', () => {
  const group = last => one({ status: 'idle', statusUpdatedAt: NOW - 9 * MIN }, [text('Done')],
    mac => mac.transcript('cli-1', [last], { agent: 'a1', at: NOW - 8 * MIN }))
  const working = group(use('Bash'))
  assert.deepEqual([working.group, working.at, working.doing], ['background', NOW - 9 * MIN, ''])
  const ended = group(text('Done'))
  assert.deepEqual([ended.group, ended.agents.length], ['finished', 1])
})

test('a notice that comes while an agent is at work does not hide that it was stopped', () => {
  const notice = prompt('<task-notification>\n<task-id>b2</task-id>\n<status>completed</status>', { origin: { kind: 'task-notification' } })
  const call = use('Agent', {}, { call: 'call_agent' }), stopped = result('call_agent', { block: { is_error: true } })
  for (const main of [[call, stopped], [call, notice, stopped]]) assert.equal(agentsOf([use('Read')], { main }).some(agent => agent.isWorking), false)
  assert.equal(agentsOf([use('Read')], { main: [call, notice] })[0].isWorking, true)
})

test('lists working agents first, without the ones Claude Code runs for itself', () => {
  const session = one({}, [use('Agent')], mac => {
    mac.transcript('cli-1', [text('Done')], { agent: 'a1' })
    mac.transcript('cli-1', [use('Read')], { agent: 'a2', at: NOW - MIN })
    mac.transcript('cli-1', [use('Read')], { agent: 'acompact-1' })
    mac.transcript('cli-1', [use('Read')], { agent: 'aprompt_suggestion-1' })
  })
  assert.deepEqual(session.agents.map(one => one.id), ['a2', 'a1'])
})

test('reads only the end of a large transcript, also when the cut is inside a character', () => {
  const big = 2 * 1024 * 1024
  for (const shift of [0, 1, 2, 3]) {
    const mac = fakeMac(NOW)
    mac.live(1, { status: 'busy' })
    mac.transcript('cli-1', [prompt('\u{1F600}'.repeat(big / 4) + 'x'.repeat(shift)), prompt('Go on', { timestamp: time(3 * MIN) }), use('Read', { file_path: '/a/Übersicht €.md' })])
    const [session] = mac.collect()
    assert.deepEqual([session.doing, session.startedAt], ['Reading Übersicht €.md', NOW - 3 * MIN])
    assert.deepEqual(mac.reads.map(one => one.length), [256 * 1024])
  }
})

test('reads further back until it finds an answer, but not without end', () => {
  const read = size => {
    const mac = fakeMac(NOW)
    mac.live(1, { status: 'busy' })
    mac.transcript('cli-1', [prompt('Go'), use('Read', { file_path: 'a.ts' }, { call: 'c1' }), result('c1', { block: { content: 'x'.repeat(size) } })])
    const [session] = mac.collect()
    return [session.doing, mac.reads.length, Math.max(...mac.reads.map(one => one.length))]
  }
  assert.deepEqual(read(500 * 1024).slice(0, 2), ['Reading a.ts', 2])
  assert.deepEqual(read(9 * 1024 * 1024), ['', 3, 4 * 1024 * 1024])
})

test('does not read a transcript again until it has changed, and then only what was added', () => {
  const mac = fakeMac(NOW)
  mac.live(1, { status: 'busy' })
  const path = mac.transcript('cli-1', [prompt('Go'), use('Read', { file_path: 'a.ts' })])
  const ofAgent = mac.transcript('cli-1', [use('Read', { file_path: 'b.ts' })], { agent: 'a1' })
  mac.run()
  assert.deepEqual(mac.reads.splice(0).map(one => one.path), [ofAgent, path])
  mac.tick(5)
  mac.tick(5)
  assert.deepEqual(mac.reads, [])
  assert.equal(mac.commands.length, 4) // One of them for opening the overview.

  const size = Buffer.byteLength(mac.files[path].text)
  // The second line is half written at first.
  const [line, next] = [use('Edit', { file_path: 'c.ts' }), use('Edit', { file_path: 'ü.ts' })].map(row => Buffer.from(JSON.stringify(row) + '\n'))
  const cut = next.indexOf(0xc3) + 1
  const write = bytes => { mac.files[path] = { at: mac.now / 1000, bytes: Buffer.concat([Buffer.from(mac.files[path].text || ''), ...bytes]) } }
  const start = mac.files[path].text
  write([line, next.subarray(0, cut)])
  assert.equal(mac.collect()[0].doing, 'Editing c.ts')
  assert.deepEqual(mac.reads.splice(0), [{ path, from: size, length: line.length + cut }])
  mac.files[path].text = start
  write([line, next])
  assert.equal(mac.collect()[0].doing, 'Editing ü.ts')
  assert.deepEqual(mac.reads.splice(0), [{ path, from: size + line.length, length: next.length }])

  // A file that became shorter is a new one.
  mac.now += 1000
  mac.transcript('cli-1', [use('Read', { file_path: 'd.ts' })])
  assert.equal(mac.collect()[0].doing, 'Reading d.ts')
})

test('a transcript that was replaced by another, larger file is read from its start', () => {
  const mac = fakeMac(NOW)
  mac.live(1, { status: 'busy' })
  const path = mac.transcript('cli-1', [prompt('Go'), use('Read', { file_path: 'a.ts' })])
  mac.files[path].madeAt = NOW / 1000 - 60
  assert.equal(mac.collect()[0].asked, 'Go')

  // Written to another file, which then took the name of the first.
  mac.now += 1000
  mac.transcript('cli-1', [prompt('Do something else, with many more words than before'), use('Edit', { file_path: 'b.ts' }), use('Edit', { file_path: 'c.ts' })])
  mac.files[path].madeAt = mac.now / 1000
  const row = mac.collect()[0]
  assert.deepEqual([row.asked, row.doing], ['Do something else, with many more words than before', 'Editing c.ts'])
  assert.deepEqual(mac.reads.at(-1), { path, from: 0, length: Buffer.byteLength(mac.files[path].text) })
})

test('a saved file opens only a desktop session, and its texts are made plain', () => {
  const mac = fakeMac(NOW)
  const ask = { standingAsk: { question: 'Well?' } }
  mac.save('local_a', { ...ask, sessionId: '/Applications/Other.app' })
  mac.save('local_b', { ...ask, sessionId: 5 })
  mac.save('local_c', { ...ask, title: 'Good\u202e title\n' + 'x'.repeat(5000), cwd: '/Users/x/my\u202eshop' })
  mac.live(1, { status: 'busy', name: 'In a\u202e terminal' })
  const rows = mac.collect()
  assert.deepEqual(rows.map(row => row.opens).filter(Boolean), ['local_c'])
  const asking = rows.find(row => row.key === 'local_c')
  assert.match(asking.title, /^Good title x+…$/)
  assert.equal(asking.title.length, 200)
  assert.equal(asking.project, 'my shop')
  assert.deepEqual(rows.filter(row => row.key !== 'local_c').map(row => row.title), ['In a terminal'])
})

test('odd, broken and unreadable files hide neither their session nor the others', () => {
  const mac = fakeMac(NOW)
  const odd = [
    'not json', '', 'null', '[]', '"type":"user"', '{"type":"assistant"}', '{"type":"assistant","message":{"content":[null,{"type":"tool_use"}]}}',
    '{"type":"user","message":{"content":[null,{"type":"text","text":5}]}}', '{"type":"user","message":null}', '{"type":"assistant","message":{"con',
  ]
  mac.live(1, { status: 'busy' })
  mac.transcript('cli-1', [...odd.slice(0, 5), use('Read', { file_path: 'a.ts' }), '{"type":"assistant","message":5', '{"type":"user","message":{"content":[null,{"type":"tool_result"}]},"toolUseResult":"Error"}'])
  for (const [index, row] of odd.entries()) {
    mac.live(10 + index, { status: 'waiting' })
    mac.transcript('cli-' + (10 + index), [row])
    mac.transcript('cli-' + (10 + index), [row], { agent: 'a1' })
    mac.meta('cli-' + (10 + index), 'a1', 'odd')
  }
  mac.live(30, { status: 'busy' })
  mac.files[mac.transcript('cli-30', [use('Read')])].isLocked = true
  mac.live(31, { status: 'busy', cwd: 5, sessionId: {}, name: 'Numbers' })
  mac.files[`${LIVE}/32.json`] = { at: 0, text: '{"pid": "32", "status": "busy"}' }
  // Valid JSON, but with a byte that is not UTF-8.
  mac.live(33, { status: 'busy' })
  const path = mac.transcript('cli-33', [use('Bash', { description: 'Run #' })])
  mac.files[path].bytes = Buffer.from(mac.files[path].text)
  mac.files[path].bytes[mac.files[path].bytes.indexOf('#')] = 0xff
  // A call to macOS that fails.
  mac.live(34, { status: 'busy' })
  Object.defineProperty(mac.apps, 34, { get() { throw new Error('made up') } })
  const all = Object.fromEntries(mac.collect().map(one => [one.key, one]))
  assert.equal(Object.keys(all).length, 1 + odd.length + 3)
  assert.equal(all['1.json'].doing, 'Reading a.ts')
  assert.equal(all['30.json'].doing, '')
  assert.match(all['33.json'].doing, /^Run /)
})

test('uses the newest transcript when a session has moved to another folder', () => {
  const session = one({}, [use('Read', { file_path: 'new.ts' })], mac =>
    mac.transcript('cli-1', [use('Read', { file_path: 'old.ts' })], { slug: '-Users-x', at: NOW - MIN }))
  assert.equal(session.doing, 'Reading new.ts')
})

test('looks with one shell command, however many sessions and agents there are', () => {
  const mac = fakeMac(NOW)
  for (let pid = 1; pid <= 5; pid++) {
    mac.live(pid, { status: 'busy', sessionId: pid === 5 ? 'a b; touch x' : 'cli-' + pid })
    for (const agent of ['a1', 'a2']) mac.transcript('cli-' + pid, [use('Read')], { agent })
  }
  mac.files[`${PROJECTS}/p/a b; touch x.jsonl`] = { at: NOW / 1000, text: '' }
  mac.collect()
  assert.equal(mac.commands.length, 1)
  assert.doesNotMatch(mac.commands[0], /touch/)
})

test('finds far back in a long transcript that an agent was stopped', () => {
  const told = { type: 'queue-operation', timestamp: time(5 * MIN), content: '<task-notification>\n<task-id>a1</task-id>\n<status>killed</status>\n</task-notification>' }
  const filler = Array.from({ length: 40 }, () => result('none', { block: { content: 'x'.repeat(10_000) }, row: { timestamp: time(3 * MIN) } }))
  const rows = [use('Agent', {}, { ago: 9 * MIN }), told, ...filler, prompt('Go on', { timestamp: time(2 * MIN) }), use('Read', {}, { ago: MIN })]
  const mac = fakeMac(NOW)
  mac.live(1, { status: 'busy' })
  const main = mac.transcript('cli-1', rows)
  mac.transcript('cli-1', [use('Bash', {}, { ago: 6 * MIN })], { agent: 'a1', at: NOW - 6 * MIN })
  assert.deepEqual(mac.collect()[0].agents.map(agent => agent.isWorking), [false])
  const reads = mac.reads.filter(read => read.path === main).length
  mac.collect()
  assert.equal(mac.reads.filter(read => read.path === main).length, reads)
})

test('a command that an agent waits for does not change since when a session works in the background', () => {
  const ended = NOW - 30 * MIN
  const at = ps => one({ status: 'idle', statusUpdatedAt: ended }, [text('Started it')], mac => {
    mac.transcript('cli-1', [use('Bash')], { agent: 'a1' })
    mac.ps = ps
  }).at
  assert.equal(at(''), ended)
  assert.equal(at('C 1 00:10'), ended)
})

test('of tools that were called together, asks about the one that changes something', () => {
  const [a, b] = [use('Read', { file_path: 'a.ts' }), use('Bash', { description: 'Delete all' })]
  b.message.id = a.message.id
  assert.equal(one({ status: 'waiting' }, [a, b]).question, 'Wants to delete all')
})

test('leaves out a crashed session whose process number another program has now', () => {
  const mac = fakeMac(NOW)
  mac.live(1, { status: 'busy', startedAt: NOW - 60 * MIN })
  mac.live(2, { status: 'busy', startedAt: NOW - 60 * MIN })
  mac.ps = 'P 1 0 05:00\rP 2 0 01:00:10'
  assert.deepEqual(mac.collect().map(session => session.key), ['2.json'])
})

const failed = (call = 'none', more = {}) => result(call, { ...more, block: { is_error: true, ...more.block } })
const idle = { status: 'idle', statusUpdatedAt: NOW - MIN }

test('shows what the person last asked, in one line', () => {
  const asked = (...rows) => one({}, [prompt('Make the button blue'), ...rows]).asked
  assert.equal(asked(), 'Make the button blue')
  assert.equal(asked(text('Done'), prompt([{ type: 'image' }, { type: 'text', text: 'And\n the\u202e border ' }]), use('Read')), 'And the border')
  assert.equal(one(idle, [prompt('Make the button blue'), text('Done')]).asked, 'Make the button blue')
  const long = asked(prompt('a'.repeat(300)))
  assert.equal(long, 'a'.repeat(119) + '…')
  // What Claude Code, another session or a command wrote is not what the person asked.
  const notices = [
    result('none'), prompt('A reminder', { isMeta: true }), prompt('In short', { isCompactSummary: true }),
    prompt('A wake', { promptSource: 'system' }), prompt('From a peer', { turnOrigin: 'peer' }), prompt('An agent ended', { turnOrigin: 'task_notification' }),
    prompt('A notice', { origin: { kind: 'task-notification' } }), prompt('<command-name>/clear</command-name>'), prompt('<command-message>clear</command-message>'),
    prompt('<local-command-stdout>x</local-command-stdout>'), prompt('<bash-input>ls</bash-input>'), prompt('[Request interrupted by user]'),
    prompt([{ type: 'text', text: ' ' }]), { ...prompt('Of an agent'), isSidechain: true },
  ]
  for (const row of notices) assert.equal(asked(row), 'Make the button blue', JSON.stringify(row))
  assert.equal(one({}, [use('Read')]).asked, '')
  assert.equal(one({}).asked, '')
})

test('shows the start of what Claude last said, as plain text, once it does not work', () => {
  const said = (words, fields = idle) => one(fields, [prompt('Go'), text('Before'), text(words), use('Read', {}, { call: 'c1' }), result('c1'), text(' \n')]).said
  assert.equal(said('## Result\n\nThe **button** now uses `save()`, see [the\u202e notes](https://example.com/a).'), 'Result The button now uses save(), see the notes.')
  assert.equal(said('Done'), 'Done')
  assert.equal(said('Done', { status: 'waiting' }), 'Done')
  assert.equal(one({ status: 'idle', statusUpdatedAt: NOW - 20 * MIN }, [text('Started it')], mac => { mac.ps = 'C 1 00:10' }).said, 'Started it')
  assert.equal(said('Done', { status: 'busy' }), '')
  assert.equal(one(idle, [use('Read')]).said, '')
  assert.equal(one(idle, [text({ odd: 1 })]).said, '')
  // Ends with a whole sentence where one fits.
  const short = 'The first part is done. Version 2. The second part too! '
  assert.equal(said(short + 'x'.repeat(300) + '. More.'), short.trim())
  assert.equal(said('The first part is done. Then: 1. ' + 'x'.repeat(300)), 'The first part is done.') // not after the number of a list
  assert.equal(said('word '.repeat(39) + 'last.'), 'word '.repeat(39) + 'last.')
  const cut = said('word '.repeat(100))
  assert.equal(cut.length, 200)
  assert.match(cut, /^(word )+word…$/)
  assert.equal([...said('\u{1F600}'.repeat(400))].length, 200)
  // The answer to the last prompt does not pass for one to the next.
  const then = (words, row) => one(idle, [prompt('Go'), text('Done'), prompt(words, row)]).said
  assert.equal(then('And now the tests'), '')
  assert.equal(then('[Request interrupted by user]'), 'Done')
  assert.equal(then('<command-name>/model</command-name>'), 'Done')
  assert.equal(then('An agent finished', { origin: { kind: 'task-notification' } }), 'Done')
})

// Puts the call of a tool before each result, as in a real transcript.
const steps = rows => rows.flatMap(row => (row.message.content[0].type === 'tool_result' ? [use('Bash'), row] : [row]))

test('says that the last steps failed, from three in a row', () => {
  const trouble = rows => one({}, steps(rows)).trouble
  const ok = result('none')
  assert.equal(trouble([failed(), failed()]), '')
  assert.equal(trouble([failed(), failed(), failed()]), 'The last 3 steps failed')
  assert.equal(trouble([ok, failed(), failed(), failed(), text('Hm'), failed()]), 'The last 4 steps failed')
  assert.equal(one(idle, steps([failed(), failed(), failed(), text('I give up')])).trouble, 'The last 3 steps failed')
  assert.equal(trouble([failed(), failed(), failed(), ok]), '')
  assert.equal(trouble([failed(), failed(), ok, failed()]), '')
  // That the person said no is neither a failure nor a success.
  const no = [
    failed('none', { block: { content: "The user doesn't want to proceed with this tool use." } }),
    failed('none', { block: { content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } }),
    failed('none', { row: { toolUseResult: 'User rejected tool use' } }),
  ]
  for (const row of no) {
    assert.equal(trouble([failed(), failed(), row]), '')
    assert.equal(trouble([failed(), failed(), row, failed()]), 'The last 3 steps failed')
  }
  assert.equal(trouble([failed(), failed(), failed('none', { row: { toolUseResult: 'Error: no such file' } })]), 'The last 3 steps failed')
  assert.equal(trouble([{ ...failed(), isSidechain: true }, failed(), failed()]), '')
  assert.equal(one({}).trouble, '')
  // A new turn starts without the failures of the last one, whoever began it.
  const three = [failed(), failed(), failed()]
  const after = (words, row) => one({}, [...steps(three), prompt(words, row)]).trouble
  assert.equal(after('Try again'), '')
  assert.equal(after('An agent finished', { origin: { kind: 'task-notification' } }), '')
  assert.equal(after('<command-name>/model</command-name>'), 'The last 3 steps failed')
})

test('shows what an agent said at its end, and that its last steps failed', () => {
  const [ended] = agentsOf([use('Read'), text('**Found** it in `a.ts`.')])
  assert.deepEqual([ended.isWorking, ended.said, ended.trouble], [false, 'Found it in a.ts.', ''])
  const handback = message => [text('I will report'), use('SubagentHandback', { message }, { call: 'c1' }), result('c1')]
  assert.equal(agentsOf(handback('## Report\nAll\u202e three pass.'))[0].said, 'Report All three pass.')
  for (const odd of ['', ' ', 5, undefined]) assert.equal(agentsOf(handback(odd))[0].said, 'I will report')
  const [working] = agentsOf([...steps([text('I will look'), failed(), failed(), failed()]), use('Read')])
  assert.deepEqual([working.isWorking, working.said, working.trouble], [true, '', 'The last 3 steps failed'])
  assert.equal(agentsOf(steps([failed(), failed(), failed(), text('I give up')]))[0].trouble, 'The last 3 steps failed')
  assert.equal(agentsOf(steps([failed(), failed(), failed(), result('none'), text('Done')]))[0].trouble, '')
  // An agent of which nothing can be read.
  const [unread] = one({}, [use('Agent')], mac => { mac.files[mac.transcript('cli-1', [use('Read')], { agent: 'a1' })].isLocked = true }).agents
  assert.deepEqual([unread.said, unread.trouble], ['', ''])
})

test('a finished session is shown for an hour', () => {
  const shown = ago => {
    const mac = fakeMac(NOW)
    mac.live(1, { status: 'idle', statusUpdatedAt: NOW - ago })
    return mac.collect().map(session => session.group)
  }
  assert.deepEqual(shown(59 * MIN), ['finished'])
  assert.deepEqual(shown(61 * MIN), [])
})

test('says when the transcript of a session last got an entry', () => {
  const rows = [prompt('Go', { timestamp: time(30 * MIN) }), use('Bash', {}, { ago: 9 * MIN })]
  const session = one({ statusUpdatedAt: NOW - 30 * MIN }, rows)
  assert.deepEqual([session.lastAt, session.at], [NOW - 9 * MIN, NOW - 30 * MIN])
  assert.equal(one(idle, [...rows, { ...use('Read', {}, { ago: MIN }), isSidechain: true }]).lastAt, NOW - 9 * MIN)
  assert.equal(one({}, [{ ...use('Read'), timestamp: 'odd' }]).lastAt, 0)
  assert.equal(one({}).lastAt, 0)
  // A working agent has it as `at`, whenever its file was last written.
  const agent = [prompt('Build it', { timestamp: time(20 * MIN) }), use('Bash', {}, { ago: 9 * MIN })]
  assert.deepEqual(agentsOf(agent, { at: NOW - 2 * MIN }).map(one => [one.isWorking, one.at]), [[true, NOW - 9 * MIN]])
})

test('tools called together fail as one step, and a new request starts afresh', () => {
  const calls = ['a', 'b', 'c'].map(call => use('Read', {}, { call }))
  for (const row of calls) row.message.id = calls[0].message.id
  assert.equal(one({}, [...calls, failed('a'), failed('b'), failed('c')]).trouble, '')

  const three = steps([failed('d'), failed('e'), failed('f')])
  assert.equal(one({}, three).trouble, 'The last 3 steps failed')
  const again = one({}, [...three, prompt('Try another way', { origin: { kind: 'human' } })])
  assert.equal(again.trouble, '')
  assert.equal(again.asked, 'Try another way')
})
