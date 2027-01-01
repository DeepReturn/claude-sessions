// Claude Sessions: a menu bar icon that shows the sessions collect.js finds. The only
// thing it stores is whether notifications are on.
const CHECK_S = 5
const NOTIFY = 'notifyWhenNeeded'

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
