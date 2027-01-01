// Runs the menu bar app under Node with stand-ins for the parts of macOS it uses, so the
// tests go through the real script, from the files it reads to what it tells the page to show.
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const COLLECT = path.join(__dirname, '..', '..', 'session-board', 'collect.js')
const APP = path.join(__dirname, '..', 'app.js')
const HOME = '/Users/x'
const LIVE = HOME + '/.claude/sessions'
const PROJECTS = HOME + '/.claude/projects'
const SAVED = HOME + '/Library/Application Support/Claude/claude-code-sessions/a/b'

const nil = { isNil: () => true }
const some = value => ({ isNil: () => false, ...value })
const box = value => ({ isNil: () => false, value })
const GROUPS = { needs: 'Needs you', working: 'Working', background: 'Still running in the background', finished: 'Finished in the last 10 min' }
function ago(ms) {
  const min = Math.floor(ms / 60000)
  return min < 1 ? 'now' : min < 60 ? min + ' min' : min < 1440 ? Math.floor(min / 60) + ' h' : Math.floor(min / 1440) + ' d'
}

function fakeMac(now) {
  const mac = {
    now,
    files: {}, // path: { text or bytes, at, madeAt }, times in seconds
    running: new Set(), // pids that are alive
    apps: {}, // pid: { path, policy }
    ps: '', // what the shell command prints
    reads: [], // { path, from, length } for each piece read of a transcript
    commands: [], opened: [], notifications: [], prefs: {}, isQuit: false,
    page: null, // what render() in the page got last
    pageText: '<!DOCTYPE html>', event: { type: 1, modifierFlags: 0 }, menusShown: 0, activated: 0,
    button: { bounds: { size: { height: 24 } }, sendActionOn() {}, performClick() { mac.menusShown++ } },
  }

  const entries = dir => [...new Set(Object.keys(mac.files)
    .filter(one => one.startsWith(dir + '/')).map(one => one.slice(dir.length + 1).split('/')[0]))]

  const ObjC = {
    import() {}, bindFunction() {},
    unwrap: one => (one && one.isNil ? (one.isNil() ? undefined : one.value) : one),
    deepUnwrap: one => ObjC.unwrap(one),
    registerSubclass: spec => {
      mac.methods = spec.methods
      $[spec.name] = { alloc: { init: { performSelectorWithObjectAfterDelay: name => call(name) } } }
    },
  }
  const call = (name, ...args) => mac.methods[name].implementation(...args)

  const web = {
    window: { makeFirstResponder() {} },
    loadHTMLStringBaseURL: html => {
      mac.loaded = ObjC.unwrap(html)
      return mac.navigation = some({ isEqual: one => one === mac.navigation })
    },
    evaluateJavaScriptCompletionHandler: script => {
      mac.script = script
      vm.runInNewContext(script, { render: data => { mac.page = JSON.parse(JSON.stringify(data)) } })
    },
  }
  const popover = mac.popover = {
    isShown: false,
    showRelativeToRectOfViewPreferredEdge() { popover.isShown = true },
    get close() {
      if (popover.isShown) call('popoverWillClose:')
      popover.isShown = false
      return undefined
    },
  }

  const bytesOf = one => (mac.files[one].bytes || Buffer.from(mac.files[one].text))
  // As on a Mac: bytes that are not valid UTF-8 as a whole give nothing at all.
  const decode = (bytes, encoding) => {
    if (encoding === 5) return box(bytes.toString('latin1'))
    try { return box(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)) } catch (_) { return nil }
  }

  const $ = value => box(value)
  Object.assign($, {
    kill: pid => (mac.running.has(pid) ? 0 : -1),
    NSHomeDirectory: () => box(HOME),
    NSUTF8StringEncoding: 4, NSISOLatin1StringEncoding: 5, NSImageLeft: 2, NSVariableStatusItemLength: -1,
    NSFileManager: { defaultManager: {
      contentsOfDirectoryAtPathError: dir => (entries(dir).length ? box(entries(dir)) : nil),
      attributesOfItemAtPathError: one => (mac.files[one]
        ? some({ fileModificationDate: { timeIntervalSince1970: mac.files[one].at }, fileSize: bytesOf(one).length,
          fileCreationDate: mac.files[one].madeAt ? some({ timeIntervalSince1970: mac.files[one].madeAt }) : nil }) : nil),
    } },
    NSString: {
      stringWithContentsOfFileEncodingError: (one, encoding) => (mac.files[one] ? decode(bytesOf(one), encoding) : nil),
      alloc: { initWithDataEncoding: decode },
    },
    NSFileHandle: { fileHandleForReadingAtPath: one => {
      if (!mac.files[one] || mac.files[one].isLocked) return nil
      let from = 0
      return some({
        seekToFileOffset: to => { from = to },
        readDataOfLength: length => {
          const data = bytesOf(one).subarray(from, from + length)
          mac.reads.push({ path: one, from, length: data.length })
          from += data.length
          return data
        },
        closeFile: undefined,
      })
    } },
    NSUserDefaults: { standardUserDefaults: {
      boolForKey: key => !!mac.prefs[key], setBoolForKey: (on, key) => { mac.prefs[key] = on },
    } },
    NSRunningApplication: { runningApplicationWithProcessIdentifier: pid => (mac.apps[pid]
      ? some({ activationPolicy: mac.apps[pid].policy, bundleURL: some({ path: box(mac.apps[pid].path) }) }) : nil) },
    NSURL: { URLWithString: text => text, fileURLWithPath: one => 'file://' + one },
    NSWorkspace: { sharedWorkspace: { openURL: url => mac.opened.push(url),
      frontmostApplication: some({ activateWithOptions: () => { mac.activated++ } }) } },
    NSApplication: { sharedApplication: {
      terminate: () => { mac.isQuit = true }, activateIgnoringOtherApps() {},
      get currentEvent() { return some(mac.event) },
    } },
    NSEvent: { pressedMouseButtons: 0, modifierFlags: 0 },
    NSEventTypeLeftMouseDown: 1, NSEventTypeLeftMouseUp: 2, NSEventTypeRightMouseDown: 3, NSEventTypeRightMouseUp: 4, NSEventModifierFlagControl: 1 << 18,
    NSMakeRect() {}, NSMakeSize() {},
    NSBundle: { mainBundle: { pathForResourceOfType: (name, type) => `/App/${name}.${type}` } },
    WKWebViewConfiguration: { alloc: { init: {
      preferences: {}, userContentController: { addScriptMessageHandlerName() {}, addUserScript() {} },
    } } },
    WKWebsiteDataStore: {},
    WKUserScript: { alloc: { initWithSourceInjectionTimeForMainFrameOnly() {} } },
    WKWebView: { alloc: { initWithFrameConfiguration: () => web } },
    NSViewController: { alloc: { init: {} } },
    NSPopover: { alloc: { init: popover } },
    NSProcessInfo: { processInfo: { environment: { objectForKey: () => nil } } },
    NSImage: { imageWithSystemSymbolNameAccessibilityDescription: name => ({ name }) },
    NSStatusBar: { systemStatusBar: { statusItemWithLength: () => ({ button: mac.button }) } },
    NSMenu: { alloc: { init: {
      addItemWithTitleActionKeyEquivalent: () => ({}),
    } } },
  })

  // What find and stat print for the transcripts that the command names.
  const found = command => {
    const ids = [...command.matchAll(/\/\.claude\/projects\/\*\/([^ /]+)\.jsonl /g)].map(one => one[1])
    const minutes = Number((/-mmin -(\d+)/.exec(command) || [])[1] || Infinity)
    return Object.keys(mac.files).filter(one => one.startsWith(PROJECTS) && one.endsWith('.jsonl')).filter(one => {
      const [, id, sub] = one.slice(PROJECTS.length + 1).split('/')
      return ids.includes(id.replace(/\.jsonl$/, ''))
        && (!sub || (sub === 'subagents' && mac.now / 1000 - mac.files[one].at < minutes * 60))
    }).map(one => 'A ' + Math.floor(mac.files[one].at) + ' ' + one)
  }
  const app = {
    doShellScript: command => { mac.commands.push(command); return [mac.ps, ...found(command)].filter(Boolean).join('\r') },
    displayNotification: (text, { withTitle }) => mac.notifications.push(withTitle + ': ' + text),
  }
  class FakeDate extends Date { static now() { return mac.now } }

  const context = vm.createContext({ ObjC, $, Application: { currentApplication: () => app }, Date: FakeDate })
  const source = fs.readFileSync(COLLECT, 'utf8') + fs.readFileSync(APP, 'utf8')
  vm.runInContext(source, context, { filename: 'sessions.js' })

  return Object.assign(mac, {
    // Starts the app, and opens the overview once its page has loaded.
    run: () => {
      mac.files['/App/overview.html'] = { text: mac.pageText, at: 0 }
      context.run()
      call('webView:didFinishNavigation:', web, mac.navigation)
      mac.press()
    },
    press: event => {
      mac.event = { type: 1, modifierFlags: 0, ...event }
      call('pressIcon:')
    },
    call,
    send: (name, value) => call('userContentController:didReceiveScriptMessage:', null, { body: box({ name, value }) }),
    collect: () => JSON.parse(JSON.stringify(context.collect(mac.now))),
    modelName: id => context.modelName(id),
    tick: seconds => { mac.now += seconds * 1000; context.idle() },
    elapsedMs: text => context.elapsedMs(text),
    // A session that is running now, as Claude Code writes it.
    live: (pid, fields) => {
      mac.running.add(pid)
      mac.files[`${LIVE}/${pid}.json`] = { at: mac.now / 1000, text: JSON.stringify({
        pid, sessionId: 'cli-' + pid, cwd: '/Users/x/projects/shop', name: 'Session ' + pid, statusUpdatedAt: mac.now, ...fields }) }
    },
    // A session as the desktop app saves it.
    save: (id, fields) => {
      mac.files[`${SAVED}/${id}.json`] = { at: mac.now / 1000, text: JSON.stringify({
        sessionId: id, title: 'Title ' + id, cwd: '/Users/x/projects/shop', lastActivityAt: mac.now, ...fields }) }
    },
    titles: () => Object.entries(GROUPS).flatMap(([group, title]) => {
      const rows = mac.page.sessions.filter(row => row.group === group)
        .map(row => `${row.title}  (${row.project}, ${ago(mac.page.now - row.at)})`)
      return rows.length ? [title, ...rows] : []
    }),
    // A transcript, as Claude Code writes it: of a session, or of an agent of that session.
    // A row without a time of its own gets that of the file.
    transcript: (id, rows, { agent, at = mac.now, slug = '-Users-x-projects-shop' } = {}) => {
      const one = `${PROJECTS}/${slug}/${id}${agent ? '/subagents/agent-' + agent : ''}.jsonl`
      mac.files[one] = { at: at / 1000, text: rows.map(row => (typeof row === 'string' ? row
        : JSON.stringify({ isSidechain: !!agent, timestamp: new Date(at).toISOString(), ...row })) + '\n').join('') }
      return one
    },
    meta: (id, agent, fields, slug = '-Users-x-projects-shop') => {
      mac.files[`${PROJECTS}/${slug}/${id}/subagents/agent-${agent}.meta.json`] = { at: mac.now / 1000, text: JSON.stringify(fields) }
    },
    click: title => {
      const one = mac.page.sessions.find(row => row.title.startsWith(title))
      if (!one || !one.opens) throw new Error('Nothing to click: ' + title)
      mac.send('open', one.opens)
    },
  })
}

module.exports = { fakeMac, LIVE, SAVED, PROJECTS }
