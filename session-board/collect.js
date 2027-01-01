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
const SEEN_ASK_MS = 24 * 3600000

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
      saved[path] = {
        fileAt: at, id: d.sessionId, title: d.title, cwd: d.originCwd || d.cwd || '', at: d.lastActivityAt || 0,
        isAsking: !!d.standingAsk && !d.isArchived,
        isSeen: (d.lastFocusedAt || 0) >= (d.lastActivityAt || 0),
      }
    }
  }
  for (const path of Object.keys(saved)) if (!seen[path]) delete saved[path]
}

const projectOf = cwd => cwd.split('/.claude/worktrees/')[0].split('/').filter(Boolean).pop() || ''

// ps prints a running time as [[days-]hours:]minutes:seconds.
function elapsedMs(text) {
  const [clock, days] = text.split('-').reverse()
  return ((Number(days) || 0) * 86400 + clock.split(':').reduce((sum, part) => sum * 60 + Number(part), 0)) * 1000
}

// A session says "idle" as soon as its turn ends, also when a command or an agent
// it started is still running. Finds those: { pid: start of the newest command }
// and { Claude Code session id: last write of an agent }. Also { pid: parent pid }.
function readBackground(cliIds) {
  const commands = {}, agents = {}, parents = {}
  const dirs = cliIds.filter(id => /^[\w-]+$/.test(id)).map(id => '"$HOME"/.claude/projects/*/' + id + '/subagents')
  let text = ''
  try {
    text = app.doShellScript("ps -axww -o pid=,ppid=,etime=,command= | awk '{print \"P\", $1, $2} /[s]hell-snapshots\\//{print \"C\", $2, $3}'; "
      + (dirs.length ? 'find ' + dirs.join(' ') + " -name 'agent-*.jsonl' -mmin -2 -exec stat -f 'A %m %N' {} + 2>/dev/null; " : '') + 'true')
  } catch (_) {}
  const now = Date.now()
  for (const line of text.split(/[\r\n]+/)) {
    const [kind, a, ...rest] = line.split(' ')
    if (kind === 'P') parents[a] = Number(rest[0])
    if (kind === 'C') commands[a] = Math.max(commands[a] || 0, now - elapsedMs(rest[0]))
    if (kind === 'A') {
      const id = rest.join(' ').split('/subagents/')[0].split('/').pop()
      agents[id] = Math.max(agents[id] || 0, Number(a) * 1000)
    }
  }
  return { commands, agents, parents }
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
  startedAt: 0, // start of the turn that is running, or else of the session
  question: '', // what it asks you
  doing: '', // one short line, such as 'Editing csv.ts'
  model: '', // such as 'Opus 5.6'
  contextTokens: 0,
  commands: [], // { startedAt } for each command still running in the background
  agents: [], // { id, title, type, doing, startedAt, at, isWorking }
}

function collect(now) {
  const live = names(LIVE).filter(name => name.endsWith('.json')).map(name => [name, readJson(LIVE + '/' + name)])
    .filter(([, d]) => d && d.pid && $.kill(d.pid, 0) === 0)
  // When a turn starts or ends, an open question may have been answered.
  const before = liveStatus
  liveStatus = Object.fromEntries(live.map(([name, d]) => [name, d.status]))
  readSaved(now, Object.keys(liveStatus).some(name => before[name] !== liveStatus[name]))
  const byId = {}
  for (const one of Object.values(saved)) byId[one.id] = one
  const rows = {}
  for (const one of Object.values(saved)) {
    if (one.isAsking && (!one.isSeen || now - one.at <= SEEN_ASK_MS)) rows[one.id] = { ...BLANK, key: one.id, opens: one.id, title: one.title, project: projectOf(one.cwd), at: one.at, group: 'needs' }
  }
  const { commands, agents, parents } = readBackground(live.map(([, d]) => d.sessionId || ''))
  for (const [name, d] of live) {
    let at = d.statusUpdatedAt || d.updatedAt || 0
    // An agent counts only if it wrote after the turn ended.
    const background = commands[d.pid] || (agents[d.sessionId] > at + 5000 ? at : 0)
    const group = d.status === 'waiting' ? 'needs'
      : d.status === 'busy' ? 'working'
      : background ? 'background'
      : now - at <= RECENT_MS ? 'finished' : ''
    if (group === 'background') at = background
    const id = /^local_[\w-]+$/.test(d.hostSessionId) ? d.hostSessionId : ''
    if ((group === 'finished' || group === 'background') && rows[id]) continue
    if (group === '') continue
    rows[id || name] = {
      ...BLANK, startedAt: d.startedAt || 0,
      key: id || name, opens: id || appOf(d.pid, parents), title: (byId[id] && byId[id].title) || d.name || 'Untitled session',
      project: projectOf(d.cwd || ''), at, group,
    }
  }
  return Object.values(rows).sort((a, b) => b.at - a.at)
}

// The app has its own run(), which replaces this one.
function run() { return JSON.stringify(collect(Date.now())) }
