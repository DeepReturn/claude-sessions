// Runs the menu bar app under Node with stand-ins for the parts of macOS it uses, so the
// tests go through the real script, from the files it reads to the menu it builds.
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

function fakeMac(now) {
  const mac = {
    now,
    files: {}, // path: { text or bytes, at, madeAt }, times in seconds
    running: new Set(), // pids that are alive
    apps: {}, // pid: { path, policy }
    ps: '', // what the shell command prints
    reads: [], // { path, from, length } for each piece read of a transcript
    commands: [], opened: [], notifications: [], prefs: {}, isQuit: false,
    menu: [], button: { performClick() {} },
  }

  const entries = dir => [...new Set(Object.keys(mac.files)
    .filter(one => one.startsWith(dir + '/')).map(one => one.slice(dir.length + 1).split('/')[0]))]

  const ObjC = {
    import() {}, bindFunction() {},
    unwrap: one => (one && one.isNil ? (one.isNil() ? undefined : one.value) : one),
    deepUnwrap: one => ObjC.unwrap(one),
    registerSubclass: spec => {
      mac.methods = spec.methods
      $[spec.name] = { alloc: { init: {} } }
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
    NSWorkspace: { sharedWorkspace: { openURL: url => mac.opened.push(url) } },
    NSApplication: { sharedApplication: { terminate: () => { mac.isQuit = true } } },
    NSProcessInfo: { processInfo: { environment: { objectForKey: () => nil } } },
    NSImage: { imageWithSystemSymbolNameAccessibilityDescription: name => ({ name }) },
    NSStatusBar: { systemStatusBar: { statusItemWithLength: () => ({ button: mac.button }) } },
    NSMenuItem: {
      alloc: { initWithTitleActionKeyEquivalent: (title, action) => ({ title, action }) },
      sectionHeaderWithTitle: title => ({ title, isHeader: true }),
      separatorItem: { title: '-' },
    },
    NSMenu: { alloc: { get init() {
      return { addItem: one => mac.menu.push(one), get removeAllItems() { mac.menu.length = 0; return undefined } }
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
    run: () => context.run(),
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
    titles: () => mac.menu.map(one => one.title),
    click: title => {
      const one = mac.menu.find(item => item.title.startsWith(title))
      if (!one || !one.action) throw new Error('Nothing to click: ' + title)
      mac.methods[one.action].implementation({ representedObject: one.representedObject })
    },
  })
}

module.exports = { fakeMac, LIVE, SAVED, PROJECTS }
