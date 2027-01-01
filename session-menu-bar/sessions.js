// Claude Sessions: a top bar icon listing the Claude sessions on this Mac.
// Reads two sets of local files and sends nothing anywhere. The only thing it
// stores is whether notifications are on.
ObjC.import('Cocoa')
ObjC.bindFunction('kill', ['int', ['int', 'int']])

const HOME = ObjC.unwrap($.NSHomeDirectory())
const LIVE = HOME + '/.claude/sessions'
const SAVED = HOME + '/Library/Application Support/Claude/claude-code-sessions'
const CHECK_S = 5
const SAVED_S = 30
const RECENT_MS = 10 * 60000
const SEEN_ASK_MS = 24 * 3600000
const NOTIFY = 'notifyWhenNeeded'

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
    if (one.isAsking && (!one.isSeen || now - one.at <= SEEN_ASK_MS)) rows[one.id] = { key: one.id, opens: one.id, title: one.title, project: projectOf(one.cwd), at: one.at, group: 'needs' }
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
      key: id || name, opens: id || appOf(d.pid, parents), title: (byId[id] && byId[id].title) || d.name || 'Untitled session',
      project: projectOf(d.cwd || ''), at, group,
    }
  }
  return Object.values(rows).sort((a, b) => b.at - a.at)
}

function ago(ms) {
  const min = Math.floor(ms / 60000)
  if (min < 1) return 'now'
  if (min < 60) return min + ' min'
  return min < 1440 ? Math.floor(min / 60) + ' h' : Math.floor(min / 1440) + ' d'
}

const GROUPS = [['needs', 'Needs you'], ['working', 'Working'],
  ['background', 'Still running in the background'], ['finished', 'Finished in the last 10 min']]

ObjC.registerSubclass({
  name: 'ClaudeSessionsTarget',
  protocols: ['NSMenuDelegate'],
  methods: {
    'openSession:': {
      types: ['void', ['id']],
      implementation: item => {
        const id = ObjC.unwrap(item.representedObject)
        const url = id.startsWith('/') ? $.NSURL.fileURLWithPath(id)
          : /^local_[\w-]+$/.test(id) ? $.NSURL.URLWithString('claude://claude.ai/epitaxy/' + id) : null
        if (url) $.NSWorkspace.sharedWorkspace.openURL(url)
      },
    },
    'toggleNotify:': {
      types: ['void', ['id']],
      implementation: _ => {
        const isOn = !notifies()
        $.NSUserDefaults.standardUserDefaults.setBoolForKey(isOn, NOTIFY)
        // Sent right away, so macOS asks for permission now and not at the first question.
        if (isOn) notify('Notifications are on', 'You hear from Claude Sessions when a session needs you.')
      },
    },
    'quitApp:': { types: ['void', ['id']], implementation: _ => $.NSApplication.sharedApplication.terminate(null) },
    'menuNeedsUpdate:': { types: ['void', ['id']], implementation: _ => refresh() },
  },
})

let target, item, menu
let known // The sessions that needed you at the last look; unset before the first.

const notifies = () => !!$.NSUserDefaults.standardUserDefaults.boolForKey(NOTIFY)
function notify(title, text) {
  try { app.displayNotification(text, { withTitle: title }) } catch (_) {}
}

function notifyNew(needing) {
  const added = known ? needing.filter(row => !known.includes(row.key)) : []
  known = needing.map(row => row.key)
  if (!added.length || !notifies()) return
  if (added.length === 1) notify('Claude needs you', added[0].title + (added[0].project ? ' (' + added[0].project + ')' : ''))
  else notify(added.length + ' Claude sessions need you', added.map(row => row.title).join(', '))
}

function addItem(title, action, id, isOn) {
  const one = $.NSMenuItem.alloc.initWithTitleActionKeyEquivalent(title, action || null, '')
  if (action) one.target = target
  if (id) one.representedObject = $(id)
  if (isOn) one.state = 1
  menu.addItem(one)
}

function refresh() {
  const now = Date.now()
  const rows = collect(now)
  menu.removeAllItems
  for (const [group, title] of GROUPS) {
    const mine = rows.filter(row => row.group === group)
    if (!mine.length) continue
    menu.addItem($.NSMenuItem.sectionHeaderWithTitle(title))
    for (const row of mine) {
      const name = row.title.length > 50 ? row.title.slice(0, 49) + '…' : row.title
      addItem(name + '  (' + row.project + ', ' + ago(now - row.at) + ')', row.opens ? 'openSession:' : null, row.opens)
    }
  }
  if (!rows.length) addItem('Nothing running, and nothing needs you')
  menu.addItem($.NSMenuItem.separatorItem)
  addItem('Notify me when a session needs me', 'toggleNotify:', null, notifies())
  addItem('Quit Claude Sessions', 'quitApp:')

  const needing = rows.filter(row => row.group === 'needs')
  notifyNew(needing)
  const needs = needing.length
  const working = rows.filter(row => row.group === 'working' || row.group === 'background').length
  const image = $.NSImage.imageWithSystemSymbolNameAccessibilityDescription(needs ? 'bell.badge.fill' : 'terminal', 'Claude Sessions')
  item.button.image = image
  item.button.imagePosition = $.NSImageLeft
  item.button.title = needs ? ' ' + needs : working ? ' ' + working : ''
  item.button.toolTip = needs + ' need you, ' + working + ' running'
}

function run() {
  if (item) return
  target = $.ClaudeSessionsTarget.alloc.init
  menu = $.NSMenu.alloc.init
  menu.autoenablesItems = true
  menu.delegate = target
  item = $.NSStatusBar.systemStatusBar.statusItemWithLength($.NSVariableStatusItemLength)
  item.menu = menu
  refresh()
  const dump = ObjC.unwrap($.NSProcessInfo.processInfo.environment.objectForKey('CLAUDE_SESSIONS_DUMP'))
  if (dump) {
    const lines = ['icon: ' + !item.button.image.isNil() + ' title:' + ObjC.unwrap(item.button.title) + ' visible: ' + item.isVisible]
    for (let i = 0; i < menu.numberOfItems; i++) lines.push(ObjC.unwrap(menu.itemAtIndex(i).title))
    $(lines.join('\n')).writeToFileAtomicallyEncodingError(dump, true, $.NSUTF8StringEncoding, null)
  }
}

// Clicking the app again (Dock, Desktop, Spotlight) opens the list.
function reopen() { if (item) item.button.performClick(null) }

function idle() {
  if (item) refresh()
  return CHECK_S
}
