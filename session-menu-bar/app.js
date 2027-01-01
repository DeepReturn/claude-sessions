// Claude Sessions: a menu bar icon that opens an overview of the sessions collect.js finds.
// The overview is a web page, view/overview.html, which build.sh puts into the app. The
// only thing the app stores is whether notifications are on.
ObjC.import('WebKit')

const CHECK_S = 5
const NOTIFY = 'notifyWhenNeeded'
const WIDTH = 420
const HEIGHT = 640

ObjC.registerSubclass({
  name: 'ClaudeSessionsTarget',
  methods: {
    'pressIcon:': {
      types: ['void', ['id']],
      implementation: _ => {
        // The buttons and keys that are down now, as the current event can already be another one.
        // Control counts only with the mouse: VoiceOver presses the icon with Control and Option.
        const down = Number($.NSEvent.pressedMouseButtons)
        const isRight = (down & 2) !== 0
          || ((down & 1) !== 0 && (Number($.NSEvent.modifierFlags) & $.NSEventModifierFlagControl) !== 0) || wasRight()
        // Only once this press is over: the menu would take its end, and the icon the next press.
        if (isRight) target.performSelectorWithObjectAfterDelay('showQuitMenu:', $(), 0)
        else if (popover.isShown) closeOverview()
        // The press that closes the popover also arrives here, and must not open it again.
        else if (Date.now() - closedAt > 200) openOverview()
      },
    },
    'popoverWillClose:': { types: ['void', ['id']], implementation: _ => { closedAt = Date.now() } },
    'showQuitMenu:': { types: ['void', ['id']], implementation: _ => showQuitMenu() },
    'quitApp:': { types: ['void', ['id']], implementation: _ => quit() },
    'userContentController:didReceiveScriptMessage:': {
      types: ['void', ['id', 'id']],
      implementation: (_, message) => receive(ObjC.deepUnwrap(message.body)),
    },
    // The page never leads anywhere else. Whatever loads after it, also a reload, would leave it empty.
    'webView:didStartProvisionalNavigation:': { types: ['void', ['id', 'id']], implementation: (_, one) => { if (!isOurs(one)) loadPage() } },
    'webView:didFinishNavigation:': {
      types: ['void', ['id', 'id']],
      implementation: (_, one) => {
        if (!isOurs(one)) return
        isLoaded = true
        if (popover.isShown) draw()
      },
    },
    // macOS may end the page's process to free memory.
    'webViewWebContentProcessDidTerminate:': { types: ['void', ['id']], implementation: _ => loadPage() },
  },
})

// Cocoa alone doesn't keep these alive, so they stay here for as long as the app runs.
let target, item, quitMenu, popover, web
let before // The app that was in front before the overview opened.
// An object that is left out must be $(), as null arrives as an object of its own. But a
// callback must be a function, or the app crashes once it is called.
const ignore = () => {}
let isLoaded = false
let loading // The load of the page that we asked for, as WebKit names it.
const isOurs = one => !one.isNil() && !!loading && !!one.isEqual(loading)
let closedAt = 0
let rows = []
let problem = ''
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

// A quick right click can be over before its action arrives.
function wasRight() {
  const event = $.NSApplication.sharedApplication.currentEvent
  if (event.isNil()) return false
  const type = Number(event.type)
  return [$.NSEventTypeRightMouseDown, $.NSEventTypeRightMouseUp].includes(type)
    || ([$.NSEventTypeLeftMouseDown, $.NSEventTypeLeftMouseUp].includes(type) && (Number(event.modifierFlags) & $.NSEventModifierFlagControl) !== 0)
}

// An icon that has a menu shows it at every click, so it has one only for this click.
function showQuitMenu() {
  popover.close
  item.menu = quitMenu
  item.button.performClick($())
  item.menu = $()
}

const quit = () => $.NSApplication.sharedApplication.terminate(null)

// What the page asks for. It shows text that isn't ours, so only what is listed is opened.
function receive(message) {
  const { name, value } = message || {}
  if (name === 'open' && rows.some(row => row.opens === value)) openSession(value)
  if (name === 'notify') switchNotify(!!value)
  if (name === 'close') closeOverview()
  if (name === 'quit') quit()
}

function openSession(id) {
  const url = id.startsWith('/') ? $.NSURL.fileURLWithPath(id)
    : /^local_[\w-]+$/.test(id) ? $.NSURL.URLWithString('claude://claude.ai/epitaxy/' + id) : null
  if (!url) return
  popover.close
  $.NSWorkspace.sharedWorkspace.openURL(url)
}

function switchNotify(isOn) {
  $.NSUserDefaults.standardUserDefaults.setBoolForKey(isOn, NOTIFY)
  // Sent right away, so macOS asks for permission now and not at the first question.
  if (isOn) notify('Notifications are on', 'You hear from Claude Sessions when a session needs you.')
}

function look() {
  try {
    rows = collect(Date.now())
    problem = ''
  } catch (_) {
    problem = 'The session files could not be read, so this list may be out of date. Claude Sessions may need an update.'
  }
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

function draw() {
  // The data becomes part of a script, so nothing in it may end the script.
  const data = JSON.stringify({ now: Date.now(), notifies: notifies(), problem, sessions: rows })
    .replace(/[<\u2028\u2029]/g, one => '\\u' + one.charCodeAt(0).toString(16).padStart(4, '0'))
  web.evaluateJavaScriptCompletionHandler('render(' + data + ')', ignore)
}

function openOverview() {
  look()
  if (isLoaded) draw()
  // Without this it would take the look of the menu bar, which can be dark in light mode.
  popover.appearance = $.NSApplication.sharedApplication.effectiveAppearance
  popover.showRelativeToRectOfViewPreferredEdge(item.button.bounds, item.button, $.NSMinYEdge)
  before = $.NSWorkspace.sharedWorkspace.frontmostApplication
  // An app without a Dock icon gets no key presses until it is made active.
  $.NSApplication.sharedApplication.activateIgnoringOtherApps(true)
  web.window.makeKeyWindow
  web.window.makeFirstResponder(web)
}

// Typing goes on in the app that was in front.
function closeOverview() {
  popover.close
  if (before && !before.isNil()) before.activateWithOptions(0)
}

function pagePath() { return $.NSBundle.mainBundle.pathForResourceOfType('overview', 'html') }

function loadPage() {
  isLoaded = false
  loading = web.loadHTMLStringBaseURL($.NSString.stringWithContentsOfFileEncodingError(pagePath(), $.NSUTF8StringEncoding, null), $())
}

// The menu of a right click in the page would offer Reload.
const IN_PAGE = `addEventListener('contextmenu', event => event.preventDefault())
addEventListener('keydown', event => {
  if (event.key === 'Escape' && !event.defaultPrevented) webkit.messageHandlers.app.postMessage({ name: 'close' })
})`

function makeOverview() {
  const config = $.WKWebViewConfiguration.alloc.init
  config.websiteDataStore = $.WKWebsiteDataStore.nonPersistentDataStore
  config.preferences.tabFocusesLinks = true // Without it, Tab skips buttons.
  config.userContentController.addScriptMessageHandlerName(target, 'app')
  config.userContentController.addUserScript(
    $.WKUserScript.alloc.initWithSourceInjectionTimeForMainFrameOnly(IN_PAGE, $.WKUserScriptInjectionTimeAtDocumentStart, true))
  web = $.WKWebView.alloc.initWithFrameConfiguration($.NSMakeRect(0, 0, WIDTH, HEIGHT), config)
  web.navigationDelegate = target
  const controller = $.NSViewController.alloc.init
  controller.view = web
  popover = $.NSPopover.alloc.init
  popover.contentViewController = controller
  popover.contentSize = $.NSMakeSize(WIDTH, HEIGHT)
  popover.behavior = $.NSPopoverBehaviorTransient
  popover.delegate = target
  loadPage()
}

function run() {
  if (item) return
  target = $.ClaudeSessionsTarget.alloc.init
  quitMenu = $.NSMenu.alloc.init
  quitMenu.addItemWithTitleActionKeyEquivalent('Quit Claude Sessions', 'quitApp:', '').target = target
  item = $.NSStatusBar.systemStatusBar.statusItemWithLength($.NSVariableStatusItemLength)
  item.button.target = target
  item.button.action = 'pressIcon:'
  item.button.sendActionOn($.NSEventMaskLeftMouseDown | $.NSEventMaskRightMouseDown)
  makeOverview()
  look()
}

// For test/app.sh: writes what the app shows to the file, and a picture of it next to it.
let dumpTo = ObjC.unwrap($.NSProcessInfo.processInfo.environment.objectForKey('CLAUDE_SESSIONS_DUMP'))
function dump(path) {
  openOverview()
  web.takeSnapshotWithConfigurationCompletionHandler($(), image => {
    $.NSBitmapImageRep.imageRepWithData(image.TIFFRepresentation)
      .representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $()).writeToFileAtomically(path + '.png', true)
    web.evaluateJavaScriptCompletionHandler('document.body.innerText', text => {
      const icon = 'icon: ' + !item.button.image.isNil() + ' title:' + ObjC.unwrap(item.button.title) + ' visible: ' + item.isVisible
      $(icon + '\n' + ObjC.unwrap(text) + '\n').writeToFileAtomicallyEncodingError(path, true, $.NSUTF8StringEncoding, null)
    })
  })
}

// Clicking the app again (Dock, Desktop, Spotlight) opens the overview.
function reopen() { if (item && !popover.isShown) openOverview() }

function idle() {
  if (!item) return CHECK_S
  look()
  if (popover.isShown && isLoaded) draw()
  if (dumpTo && isLoaded) {
    dump(dumpTo)
    dumpTo = ''
  }
  return CHECK_S
}
