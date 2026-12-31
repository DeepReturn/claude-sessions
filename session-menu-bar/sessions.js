// Claude Sessions: a top bar icon listing the Claude sessions on this Mac.
// Reads two sets of local files, writes nothing, and sends nothing anywhere.
ObjC.import('Cocoa')
ObjC.bindFunction('kill', ['int', ['int', 'int']])

const HOME = ObjC.unwrap($.NSHomeDirectory())
const LIVE = HOME + '/.claude/sessions'
const SAVED = HOME + '/Library/Application Support/Claude/claude-code-sessions'
const CHECK_S = 5
const SAVED_S = 30
const RECENT_MS = 10 * 60000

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
function readSaved(now) {
  if (now - savedAt < SAVED_S * 1000) return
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
        isAsking: !!d.standingAsk && !d.isArchived && (d.lastFocusedAt || 0) < (d.lastActivityAt || 0),
      }
    }
  }
  for (const path of Object.keys(saved)) if (!seen[path]) delete saved[path]
}

const projectOf = cwd => cwd.split('/.claude/worktrees/')[0].split('/').filter(Boolean).pop() || ''

function collect(now) {
  readSaved(now)
  const byId = {}
  for (const one of Object.values(saved)) byId[one.id] = one
  const rows = {}
  for (const one of Object.values(saved)) {
    if (one.isAsking) rows[one.id] = { id: one.id, title: one.title, project: projectOf(one.cwd), at: one.at, group: 'needs' }
  }
  for (const name of names(LIVE)) {
    if (!name.endsWith('.json')) continue
    const d = readJson(LIVE + '/' + name)
    if (!d || !d.pid || $.kill(d.pid, 0) !== 0) continue
    const at = d.statusUpdatedAt || d.updatedAt || 0
    const group = d.status === 'waiting' ? 'needs'
      : d.status === 'busy' ? 'working'
      : now - at <= RECENT_MS ? 'finished' : ''
    const id = d.hostSessionId || ''
    if (group === 'finished' && rows[id]) continue
    if (group === '') continue
    rows[id || name] = {
      id, title: (byId[id] && byId[id].title) || d.name || 'Untitled session',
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

const GROUPS = [['needs', 'Needs you'], ['working', 'Working'], ['finished', 'Finished in the last 10 min']]

ObjC.registerSubclass({
  name: 'ClaudeSessionsTarget',
  protocols: ['NSMenuDelegate'],
  methods: {
    'openSession:': {
      types: ['void', ['id']],
      implementation: item => {
        const id = ObjC.unwrap(item.representedObject)
        if (!/^local_[\w-]+$/.test(id)) return
        $.NSWorkspace.sharedWorkspace.openURL($.NSURL.URLWithString('claude://claude.ai/epitaxy/' + id))
      },
    },
    'quitApp:': { types: ['void', ['id']], implementation: _ => $.NSApplication.sharedApplication.terminate(null) },
    'menuNeedsUpdate:': { types: ['void', ['id']], implementation: _ => refresh() },
  },
})

let target, item, menu

function addItem(title, action, id) {
  const one = $.NSMenuItem.alloc.initWithTitleActionKeyEquivalent(title, action || null, '')
  if (action) one.target = target
  if (id) one.representedObject = $(id)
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
      addItem(name + '  (' + row.project + ', ' + ago(now - row.at) + ')', row.id ? 'openSession:' : null, row.id)
    }
  }
  if (!rows.length) addItem('Nothing running, and nothing needs you')
  menu.addItem($.NSMenuItem.separatorItem)
  addItem('Quit Claude Sessions', 'quitApp:')

  const needs = rows.filter(row => row.group === 'needs').length
  const working = rows.filter(row => row.group === 'working').length
  const image = $.NSImage.imageWithSystemSymbolNameAccessibilityDescription(needs ? 'bell.badge.fill' : 'terminal', 'Claude Sessions')
  item.button.image = image
  item.button.imagePosition = $.NSImageLeft
  item.button.title = needs ? ' ' + needs : working ? ' ' + working : ''
  item.button.toolTip = needs + ' need you, ' + working + ' working'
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
