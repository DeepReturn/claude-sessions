// Reads the Claude sessions on this Mac and sends nothing anywhere. Used by both parts:
// the menu bar app is built from this file and session-menu-bar/app.js, and the panel
// runs this file by itself, which prints the sessions as JSON.
ObjC.import('Cocoa')
ObjC.bindFunction('kill', ['int', ['int', 'int']])

const HOME = ObjC.unwrap($.NSHomeDirectory())
const LIVE = HOME + '/.claude/sessions'
const SAVED = HOME + '/Library/Application Support/Claude/claude-code-sessions'
const SAVED_S = 30
const RECENT_MS = 10 * 60000
const FINISHED_MS = 60 * 60000
const SEEN_ASK_MS = 24 * 3600000
const TAIL_BYTES = 256 * 1024
const MOST_BYTES = 4 * 1024 * 1024
// How long an agent can be silent and still count as working: while a tool runs or waits
// for permission, and while Claude writes its next step.
const TOOL_MIN = 120
const STEP_MS = 10 * 60000

const app = Application.currentApplication()
app.includeStandardAdditions = true

const names = dir => ObjC.deepUnwrap($.NSFileManager.defaultManager.contentsOfDirectoryAtPathError(dir, null)) || []
const readJson = path => {
  const text = ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null))
  try { return text ? JSON.parse(text) : null } catch (_) { return null }
}
const changedAt = path => {
  const about = $.NSFileManager.defaultManager.attributesOfItemAtPathError(path, null)
  return about.isNil() ? 0 : about.fileModificationDate.timeIntervalSince1970
}

// Text from a transcript can hold anything. Makes one short line of it, without the
// characters that change the direction of the text around them.
function line(text, max = 80) {
  if (typeof text !== 'string') return ''
  const all = [...text.slice(0, max * 4).replace(/[\s\x00-\x1f\x7f-\x9f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim()]
  return all.length > max ? all.slice(0, max - 1).join('').trim() + '…' : all.join('')
}

// The start of what Claude said, without its Markdown, up to the end of a sentence if one fits.
function saying(text) {
  if (typeof text !== 'string') return ''
  const all = line(text.slice(0, 2000).replace(/^[ \t]*#+[ \t]+/gm, '').replace(/\*\*|`+/g, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1'), 500)
  const [whole] = /^[^]{0,198}[^\s\d][.!?。](?= )/.exec(all) || []
  return all.length <= 200 ? all : whole || line(all, 200)
}
const troubleOf = one => (one && one.fails >= 3 ? 'The last ' + one.fails + ' steps failed' : '')

// 'claude-opus-5-6' is 'Opus 5.6', and the older 'claude-3-5-sonnet-20241022' is 'Sonnet 3.5'.
function modelName(id) {
  const parts = (/(?:^|[./])claude-([\w-]+)/.exec(id) || ['', ''])[1].split('-')
  const name = parts.find(part => /^[a-z]+$/.test(part))
  const version = parts.filter(part => /^\d{1,2}$/.test(part)).slice(0, 2).join('.')
  return name && version ? name[0].toUpperCase() + name.slice(1) + ' ' + version : ''
}

// What a tool does, in two forms: 'Editing csv.ts' and, when it needs permission, 'edit csv.ts'.
function phrases(tool, input) {
  const both = (now, want, rest) => [line(now + ' ' + rest), line(want + ' ' + rest)]
  const file = path => line(String(path || '').split('/').pop()) || 'a file'
  const words = name => line(name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' '))
  if (tool === 'Bash') {
    const text = line(input.description)
    return text ? [text, text.replace(/^[A-Z](?=[a-z])/, first => first.toLowerCase())] : both('Running', 'run', 'a command')
  }
  if (/^(Edit|MultiEdit|Write|NotebookEdit)$/.test(tool)) return both('Editing', 'edit', file(input.file_path || input.notebook_path))
  if (tool === 'Read') return both('Reading', 'read', file(input.file_path))
  if (/^(Grep|Glob)$/.test(tool)) return both('Searching', 'search', 'the code')
  if (/^Web(Search|Fetch)$/.test(tool)) return both('Searching', 'search', 'the web')
  if (isAgentTool(tool)) return both('Starting', 'start', 'an agent')
  if (tool === 'ExitPlanMode') return both('Showing', 'show', 'its plan')
  if (/^(TodoWrite$|Task|EnterPlanMode$)/.test(tool)) return ['Planning', 'plan']
  if (tool === 'AskUserQuestion') return ['Asking you', 'ask you']
  const server = (/^mcp__(.+?)__/.exec(tool) || [])[1]
  if (!server) return both('Using', 'use', words(tool).toLowerCase())
  // A connector can have an id in place of a name.
  const name = /^[\da-f-]{20,}$/i.test(server) ? '' : words(server.replace(/^(claude_ai|plugin)_/, ''))
  return both('Using', 'use', name ? name[0].toUpperCase() + name.slice(1) : 'a connector')
}
const isAgentTool = tool => tool === 'Agent' || tool === 'Task'

function readBytes(path, from, length) {
  const file = $.NSFileHandle.fileHandleForReadingAtPath(path)
  if (file.isNil()) return ''
  try {
    file.seekToFileOffset(from)
    // As Latin-1 every byte is one character, so a place in the text is a place in the file,
    // and a piece that starts or ends inside a character can be read. UTF-8 would give nothing.
    return ObjC.unwrap($.NSString.alloc.initWithDataEncoding(file.readDataOfLength(length), $.NSISOLatin1StringEncoding)) || ''
  } finally { file.closeFile }
}
const fromUtf8 = bytes => {
  if (!/[\x80-\xff]/.test(bytes)) return bytes
  try { return decodeURIComponent(escape(bytes)) } catch (_) { return bytes }
}

// Takes what one line of a transcript tells into the state of that transcript.
function note(one, d, isAgent) {
  if (!d || (d.isSidechain && !isAgent)) return
  const at = Date.parse(d.timestamp) || 0
  one.from = one.from || at
  const { id, content, model, usage, stop_reason: reason } = d.message || {}
  // How a session hears that an agent it did not wait for has ended or was stopped.
  const told = d.type === 'queue-operation' ? d.content : d.type === 'attachment' ? (d.attachment || {}).prompt : d.origin ? content : ''
  const [, task, status] = /^<task-notification>\s*<task-id>([\w-]+)<[^]*?<status>(\w+)</.exec(told) || []
  if (task && !/^(pending|running)$/.test(status)) one.ended.set(task, at)
  if (d.type !== 'assistant' && d.type !== 'user') return
  if (typeof d.gitBranch === 'string') one.branch = d.gitBranch === 'HEAD' ? '' : line(d.gitBranch)
  const blocks = Array.isArray(content) ? content.filter(Boolean) : []
  if (d.type === 'assistant') {
    one.last = at
    one.hasAnswer = true
    // Each block of a message has its own line. A new message means that the tools of the one before are done.
    if (id !== one.message) one.calls.clear()
    one.message = id
    for (const { type, id: call, name, input, text } of blocks) {
      if (type === 'text' && saying(text)) one.said = saying(text)
      if (type !== 'tool_use') continue
      // An agent can hand over its result in a tool call.
      if (name === 'SubagentHandback' && input && saying(input.message)) one.said = saying(input.message)
      const [doing, want] = phrases(String(name), input || {})
      const asks = name === 'AskUserQuestion' && input && Array.isArray(input.questions) ? input.questions[0] : null
      one.tool = { name, doing, want, question: asks ? line(asks.question, 300) : '' }
      one.calls.set(call, one.tool)
    }
    if (model && model !== '<synthetic>') {
      one.model = modelName(model)
      if (usage) one.contextTokens = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'].reduce((sum, key) => sum + (Number(usage[key]) || 0), 0)
    }
    one.isEnded = !!reason && !/^(tool_use|pause_turn)$/.test(reason) && !one.calls.size
    return
  }
  const results = blocks.filter(block => block.type === 'tool_result')
  const first = typeof content === 'string' ? content : (blocks.find(block => block.type === 'text') || {}).text || ''
  if (!results.length && /^<(local-command|bash-)/.test(first)) return
  one.last = at
  one.isEnded = false
  for (const { tool_use_id: call, is_error: isError, content: body } of results) {
    // That the person said no to a tool is neither a failure nor a success.
    const isNo = /^User rejected/.test(d.toolUseResult) || /^(The user doesn't want to|\[Request interrupted)/.test(typeof body === 'string' ? body : ((body || [])[0] || {}).text)
    // Tools called together are one step: when one fails, the others are cancelled.
    if (!isError) one.fails = 0
    else if (!isNo && one.failed !== one.message) {
      one.fails++
      one.failed = one.message
    }
    const { name } = one.calls.get(call) || {}
    one.calls.delete(call)
    const about = d.toolUseResult || {}
    // An agent can also start in the background. Then the result comes at once.
    if ((isAgentTool(name) || about.agentId) && (isError || about.status === 'completed')) one.ended.set(call, at)
    if (name === 'SubagentHandback' && !isError) one.isEnded = true
  }
  if (results.length || d.isMeta || d.isCompactSummary) return
  // A notice from Claude Code or from another session is not what the person asked. It can come while tools are at work.
  const isNotice = (d.origin && d.origin.kind !== 'human') || d.promptSource === 'system' || /^(peer|task_notification|system)$/.test(d.turnOrigin)
  if (!isNotice || !one.calls.size) {
    one.calls.clear()
    one.tool = null
  }
  if (first.startsWith('[Request interrupted')) one.isEnded = true
  else one.promptAt = at
  // A slash command and a stop start no new work, so what came before still counts.
  if (/^\s*(<command-|\[Request interrupted)/.test(first) || !line(first)) return
  one.fails = 0
  if (isNotice) return
  one.said = ''
  one.asked = line(first, 120)
}

// Transcripts grow to many MB. Reads only the end of each, and after that only what was added.
let transcripts = {}
let followed = {}
// Goes back to what was written at the time `since`, if that is not too far.
function follow(path, isAgent, since = Infinity) {
  const about = $.NSFileManager.defaultManager.attributesOfItemAtPathError(path, null)
  if (about.isNil()) return null
  const size = Number(about.fileSize)
  const fileAt = about.fileModificationDate.timeIntervalSince1970 * 1000
  // A file that was written anew under the same name was made at another time. 0 where the system does not say.
  const made = about.fileCreationDate.isNil() ? 0 : about.fileCreationDate.timeIntervalSince1970 * 1000
  let one = transcripts[path]
  const isShort = one && one.from > since && !one.isMost
  if (!one || isShort || one.size !== size || one.fileAt !== fileAt) {
    const take = () => {
      const bytes = readBytes(path, one.end, size - one.end)
      // The last line can be half written. It is read again when there is more.
      const end = bytes.lastIndexOf('\n') + 1
      one.end += end
      for (const row of bytes.slice(0, end).split('\n')) {
        if (!/"type":\s*"(user|assistant)"|<task-notification>/.test(row)) continue
        try { note(one, JSON.parse(fromUtf8(row)), isAgent) } catch (_) {}
      }
    }
    if (one && !isShort && size > one.size && one.made === made && size - one.end <= MOST_BYTES) take()
    else for (let length = TAIL_BYTES; ; length *= 4) {
      one = { end: Math.max(0, size - length), calls: new Map(), ended: new Map(), tool: null, hasAnswer: false, isEnded: false,
        isMost: size <= length || length >= MOST_BYTES, from: 0, last: 0, promptAt: 0, branch: '', model: '', contextTokens: 0, asked: '', said: '', fails: 0, about: one && one.about }
      take()
      if (one.isMost || (one.from <= since && one.hasAnswer && (isAgent || one.promptAt))) break
    }
    one.size = size
    one.fileAt = fileAt
    one.made = made
    one.madeAt = made || fileAt
    if (isAgent && !one.about) one.about = readJson(path.replace(/\.jsonl$/, '.meta.json'))
  }
  return followed[path] = one
}
const tryFollow = (path, isAgent, since) => { try { return path ? follow(path, isAgent, since) : null } catch (_) { return null } }

// The agents of a session that work or have ended just now, each with its transcript. The
// session's own process is alive.
function agentsOf(files, mainPath, d, turnAt, now) {
  const all = files.filter(file => file.at >= (d.startedAt || 0)).map(file => ({ ...file, one: tryFollow(file.path, true) }))
  // That an agent was stopped can stand far back in the transcript of the session.
  const main = tryFollow(mainPath, false, Math.min(...all.map(({ one }) => (one && one.last && !one.isEnded ? one.last : Infinity))))
  const ended = new Map([main, ...all.map(({ one }) => one)].flatMap(one => (one ? [...one.ended] : [])))
  return all.map(({ path, at: fileAt, one }) => {
    const id = path.split('/').pop().slice(6, -6)
    // Nothing can be read: it works if it wrote after the turn ended.
    if (!one || !one.last) return [{ id, title: 'Agent', type: '', doing: '', startedAt: fileAt, at: fileAt, isWorking: fileAt > turnAt + 5000 && now - fileAt <= 2 * 60000, said: '', trouble: '' }, null]
    const about = one.about || {}
    const endedAt = Math.max(ended.get(id) || 0, ended.get(about.toolUseId) || 0)
    // An agent that has ended can get a new message and go on.
    const isWorking = !one.isEnded && endedAt + 5000 < one.last && now - one.fileAt <= (one.calls.size ? TOOL_MIN * 60000 : STEP_MS)
    return [{
      id, title: line(about.description) || 'Agent', type: line(about.agentType),
      doing: isWorking ? doingOf(one, [...one.calls.values()].some(call => isAgentTool(call.name))) : '',
      startedAt: one.promptAt || one.madeAt, at: Math.max(one.last, endedAt), isWorking,
      said: isWorking ? '' : one.said, trouble: troubleOf(one),
    }, one]
  }).filter(([agent]) => agent.isWorking || now - agent.at <= RECENT_MS).sort(([a], [b]) => b.isWorking - a.isWorking || b.at - a.at)
}

const doingOf = (one, hasAgents) => !one || !(one.hasAnswer || one.last) ? '' : !one.tool ? 'Thinking'
  : hasAgents && isAgentTool(one.tool.name) ? 'Waiting for its agents' : one.tool.doing

// What a session that waits for you asks. While its agents work, their start is not what it asks
// about. Of tools called together, those that only read go on beside the one that waits.
function questionOf(one, hasAgents) {
  const open = one ? [...one.calls.values()].filter(call => !hasAgents || !isAgentTool(call.name)) : []
  const call = open.find(call => call.name === 'AskUserQuestion') || open.find(call => !/^(Read|Grep|Glob)$/.test(call.name)) || open[0]
  return !call ? '' : call.question || 'Wants to ' + call.want
}

// The saved files are large, so each is read again only once it has changed.
const saved = {}
let savedAt = 0
function readSaved(now, isDue) {
  if (!isDue && now - savedAt < SAVED_S * 1000) return
  savedAt = now
  const seen = {}
  for (const a of names(SAVED)) for (const b of names(SAVED + '/' + a)) {
    const dir = SAVED + '/' + a + '/' + b
    for (const name of names(dir)) {
      if (!/^local_.*\.json$/.test(name)) continue
      const path = dir + '/' + name
      const at = changedAt(path)
      seen[path] = true
      if (saved[path] && saved[path].fileAt === at) continue
      const d = readJson(path)
      if (!d) continue
      // A click opens this id, so it is only ever that of a desktop session.
      const id = /^local_[\w-]+$/.test(d.sessionId) ? d.sessionId : ''
      saved[path] = {
        fileAt: at, id, title: line(d.title, 200), cwd: d.originCwd || d.cwd || '', at: d.lastActivityAt || 0,
        isAsking: !!id && !!d.standingAsk && !d.isArchived,
        isSeen: (d.lastFocusedAt || 0) >= (d.lastActivityAt || 0),
        question: line((d.standingAsk || {}).question, 300),
      }
    }
  }
  for (const path of Object.keys(saved)) if (!seen[path]) delete saved[path]
}

const projectOf = cwd => line(String(cwd).split('/.claude/worktrees/')[0].split('/').filter(Boolean).pop())

// ps prints a running time as [[days-]hours:]minutes:seconds.
function elapsedMs(text) {
  const [clock, days] = text.split('-').reverse()
  return ((Number(days) || 0) * 86400 + clock.split(':').reduce((sum, part) => sum * 60 + Number(part), 0)) * 1000
}

// A session says "idle" as soon as its turn ends, also when a command or an agent
// it started is still running. Finds those, and the transcripts:
// commands { pid: starts of its commands }, files { Claude Code session id: { main, agents } }
// with { path, at } for each file, parents { pid: parent pid }, and startedAt { pid: its start }.
function readBackground(cliIds) {
  const commands = {}, files = {}, parents = {}, startedAt = {}
  const paths = cliIds.filter(id => /^[\w-]+$/.test(id)).map(id => '"$HOME"/.claude/projects/*/' + id).map(path => path + '.jsonl ' + path + '/subagents')
  let text = ''
  try {
    text = app.doShellScript("ps -axww -o pid=,ppid=,etime=,command= | awk '{print \"P\", $1, $2, $3} /[s]hell-snapshots\\//{print \"C\", $2, $3}'; "
      + (paths.length ? 'find ' + paths.join(' ') + " -type f -name '*.jsonl' \\( ! -name 'agent-*' -o -mmin -" + TOOL_MIN + " \\) -exec stat -f 'A %m %N' {} + 2>/dev/null; " : '') + 'true')
  } catch (_) {}
  const now = Date.now()
  for (const row of text.split(/[\r\n]+/)) {
    const [kind, a, ...rest] = row.split(' ')
    if (kind === 'P') {
      parents[a] = Number(rest[0])
      if (rest[1]) startedAt[a] = now - elapsedMs(rest[1])
    }
    if (kind === 'C') (commands[a] = commands[a] || []).push(now - elapsedMs(rest[0]))
    if (kind !== 'A') continue
    const file = { path: rest.join(' '), at: Number(a) * 1000 }
    const [dir, sub] = file.path.split('/subagents/')
    const id = dir.split('/').pop().replace(/\.jsonl$/, '')
    const mine = files[id] = files[id] || { main: null, agents: [] }
    // Claude Code also runs agents of its own, to shorten a conversation or to suggest a prompt.
    if (sub) { if (/(^|\/)agent-(?!acompact-|aprompt_suggestion-)[^/]+$/.test(sub)) mine.agents.push(file) }
    else if (!mine.main || mine.main.at < file.at) mine.main = file
  }
  return { commands, files, parents, startedAt }
}

// A session outside the desktop app has no link. Finds the app it runs in, such as
// Terminal or an editor: the nearest parent process that has a Dock icon. There is
// none inside tmux or over SSH.
function appOf(pid, parents) {
  for (let i = 0; pid > 1 && i < 30; i++, pid = parents[pid]) {
    const one = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid)
    if (!one.isNil() && Number(one.activationPolicy) === 0 && !one.bundleURL.isNil()) return ObjC.unwrap(one.bundleURL.path)
  }
  return ''
}

let liveStatus = {}

// Everything a session can show. What cannot be found out stays empty.
const BLANK = {
  key: '', // the same for as long as the session exists
  opens: '', // what a click opens: 'local_…' for a desktop session, else the path of an app, or ''
  group: '', // 'needs', 'working', 'background' or 'finished'
  title: '', project: '', branch: '',
  where: 'Claude app', // or the name of the app it runs in, such as 'Terminal'
  at: 0, // last activity; for 'needs' since when it waits
  lastAt: 0, // when its transcript last got an entry
  startedAt: 0, // start of the turn that is running, or else of the session
  question: '', // what it asks you
  asked: '', // what you last asked, in one line
  said: '', // the start of what Claude last said; '' while it works
  trouble: '', // 'The last 3 steps failed', when the newest steps all did
  doing: '', // one short line, such as 'Editing csv.ts'
  model: '', // such as 'Opus 5.6'
  contextTokens: 0,
  commands: [], // { startedAt } for each command still running in the background
  agents: [], // { id, title, type, doing, startedAt, at, isWorking, said, trouble }; said once it has ended
}

function collect(now) {
  const live = names(LIVE).filter(name => name.endsWith('.json')).map(name => [name, readJson(LIVE + '/' + name)])
    .filter(([, d]) => d && Number.isInteger(d.pid) && d.pid > 0 && $.kill(d.pid, 0) === 0)
  // When a turn starts or ends, an open question may have been answered.
  const before = liveStatus
  liveStatus = Object.fromEntries(live.map(([name, d]) => [name, d.status]))
  readSaved(now, Object.keys(liveStatus).some(name => before[name] !== liveStatus[name]))
  const byId = {}
  for (const one of Object.values(saved)) byId[one.id] = one
  const rows = {}
  for (const one of Object.values(saved)) {
    if (one.isAsking && (!one.isSeen || now - one.at <= SEEN_ASK_MS)) rows[one.id] = { ...BLANK, key: one.id, opens: one.id, title: one.title, project: projectOf(one.cwd), at: one.at, group: 'needs', question: one.question }
  }
  const { commands, files, parents, startedAt } = readBackground(live.map(([, d]) => d.sessionId || ''))
  followed = {}
  const addLive = (name, d) => {
    // The session has crashed, and another program now has its process number.
    if (d.startedAt && startedAt[d.pid] > d.startedAt + 60000) return
    let at = d.statusUpdatedAt || d.updatedAt || 0
    const id = /^local_[\w-]+$/.test(d.hostSessionId) ? d.hostSessionId : ''
    const isOn = d.status === 'waiting' || d.status === 'busy'
    const isRecent = now - at <= FINISHED_MS
    const mine = files[d.sessionId] || { main: null, agents: [] }
    const started = (commands[d.pid] || []).sort((a, b) => a - b)
    if (!isOn && !isRecent && !started.length && !mine.agents.length && !rows[id]) return
    const mainPath = mine.main && mine.main.path
    const agents = agentsOf(mine.agents, mainPath, d, at, now)
    const main = mainPath ? followed[mainPath] : null
    const working = agents.filter(([agent]) => agent.isWorking)
    const group = d.status === 'waiting' ? 'needs'
      : d.status === 'busy' ? 'working'
      : started.length || working.length ? 'background'
      : isRecent ? 'finished' : ''
    // A command that the session or an agent waits for is not one in the background. It is among the newest.
    const waited = [isOn && main, ...working.map(([, one]) => one)]
      .reduce((sum, one) => sum + (one ? [...one.calls.values()].filter(call => call.name === 'Bash').length : 0), 0)
    const details = {
      branch: main ? main.branch : '', model: main ? main.model : '', contextTokens: main ? main.contextTokens : 0,
      commands: started.slice(0, Math.max(0, started.length - waited)).map(startedAt => ({ startedAt })),
      agents: agents.map(([agent]) => agent),
      startedAt: (isOn && main && main.promptAt) || d.startedAt || 0,
      lastAt: main ? main.last : 0, asked: main ? main.asked : '', said: main && d.status !== 'busy' ? main.said : '', trouble: troubleOf(main),
    }
    if (!isOn && rows[id]) {
      Object.assign(rows[id], details)
      return
    }
    if (group === '') return
    if (group === 'background' && details.commands.length) at = details.commands[details.commands.length - 1].startedAt
    const opens = id || appOf(d.pid, parents)
    rows[id || name] = {
      ...BLANK, ...details,
      key: id || name, opens, title: (id && byId[id] && byId[id].title) || line(d.name, 200) || 'Untitled session',
      project: projectOf(d.cwd || ''), at, group,
      where: id ? 'Claude app' : opens.split('/').pop().replace(/\.app$/, ''),
      question: group === 'needs' ? questionOf(main, working.length > 0) : '',
      doing: group === 'working' ? doingOf(main, working.length > 0) : '',
    }
  }
  for (const [name, d] of live) {
    try { addLive(name, d) } catch (_) {} // One odd file must not hide the other sessions.
  }
  transcripts = followed
  return Object.values(rows).sort((a, b) => b.at - a.at)
}

// The app has its own run(), which replaces this one.
function run() { return JSON.stringify(collect(Date.now())) }
