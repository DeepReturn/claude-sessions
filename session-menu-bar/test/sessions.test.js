const assert = require('node:assert/strict')
const { test } = require('node:test')
const { fakeMac, LIVE, SAVED } = require('./fake-mac')

const NOW = Date.parse('2026-12-31T10:00:00Z')
const MIN = 60_000
const HOUR = 60 * MIN
const listed = mac => mac.titles()

test('shows nothing when there is nothing to show', () => {
  const mac = fakeMac(NOW)
  mac.run()
  assert.deepEqual(listed(mac), [])
  assert.equal(mac.button.title, '')
  assert.equal(mac.button.image.name, 'terminal')
})

test('groups sessions by need, newest first, and counts those that need you', () => {
  const mac = fakeMac(NOW)
  mac.live(1, { status: 'busy', statusUpdatedAt: NOW - 3 * MIN })
  mac.live(2, { status: 'busy' })
  mac.live(3, { status: 'waiting', statusUpdatedAt: NOW - 2 * HOUR })
  mac.live(4, { status: 'idle', statusUpdatedAt: NOW - 9 * MIN })
  mac.live(5, { status: 'idle', statusUpdatedAt: NOW - 11 * MIN })
  mac.run()
  assert.deepEqual(listed(mac), [
    'Needs you', 'Session 3  (shop, 2 h)',
    'Working', 'Session 2  (shop, now)', 'Session 1  (shop, 3 min)',
    'Finished in the last 10 min', 'Session 4  (shop, 9 min)',
  ])
  assert.equal(mac.button.title, ' 1')
  assert.equal(mac.button.image.name, 'bell.badge.fill')
  assert.equal(mac.button.toolTip, '1 need you, 2 running')
})

test('leaves out a session whose process has ended, and files it cannot read', () => {
  const mac = fakeMac(NOW)
  mac.live(1, { status: 'busy' })
  mac.running.delete(1)
  mac.files[`${LIVE}/2.json`] = { text: '{"pid": 2, ', at: 0 }
  mac.files[`${SAVED}/local_x.json`] = { text: '', at: 0 }
  mac.run()
  assert.deepEqual(listed(mac), [])
})

test('uses the title from the desktop app, and the name of the repository', () => {
  const mac = fakeMac(NOW)
  mac.save('local_1', { title: 'From the app' })
  mac.live(1, { status: 'busy', hostSessionId: 'local_1', cwd: '/Users/x/projects/shop/.claude/worktrees/w1' })
  mac.run()
  assert.deepEqual(listed(mac), ['Working', 'From the app  (shop, now)'])
})

test('keeps an open question until it is answered, archived, or a day old and seen', () => {
  const mac = fakeMac(NOW)
  const ask = { standingAsk: { question: 'Which one?' } }
  const old = NOW - 25 * HOUR
  mac.save('local_unseen', { ...ask, lastActivityAt: old, lastFocusedAt: old - 1 })
  mac.save('local_seen', { ...ask, lastActivityAt: NOW - 23 * HOUR, lastFocusedAt: NOW })
  mac.save('local_stale', { ...ask, lastActivityAt: old, lastFocusedAt: NOW })
  mac.save('local_archived', { ...ask, isArchived: true })
  mac.save('local_answered', { standingAsk: null })
  mac.run()
  assert.deepEqual(listed(mac), ['Needs you', 'Title local_seen  (shop, 23 h)', 'Title local_unseen  (shop, 1 d)'])
})

test('an ended turn does not hide an open question, but a new turn does', () => {
  const mac = fakeMac(NOW)
  mac.save('local_1', { standingAsk: {} })
  mac.live(1, { status: 'idle', hostSessionId: 'local_1' })
  mac.run()
  assert.deepEqual(listed(mac), ['Needs you', 'Title local_1  (shop, now)'])
  mac.live(1, { status: 'busy', hostSessionId: 'local_1' })
  mac.tick(5)
  assert.deepEqual(listed(mac), ['Working', 'Title local_1  (shop, now)'])
})

test('shows background work after the turn has ended', () => {
  const mac = fakeMac(NOW)
  const ended = NOW - 20 * MIN
  for (const pid of [1, 2, 3]) mac.live(pid, { status: 'idle', statusUpdatedAt: ended })
  const agent = (id, at) => `A ${at / 1000} /Users/x/.claude/projects/my shop/${id}/subagents/agent-1.jsonl`
  // 1 has a command, 2 an agent still writing, and 3 an agent that stopped with the turn.
  mac.ps = ['P 50 1', 'C 1 02:00:00', 'C 1 05:00', agent('cli-2', NOW - MIN), agent('cli-3', ended)].join('\r')
  mac.run()
  assert.deepEqual(listed(mac), ['Still running in the background', 'Session 1  (shop, 5 min)', 'Session 2  (shop, 20 min)'])
  assert.equal(mac.button.title, ' 2')
})

test('never puts a session id with special characters into the shell command', () => {
  const mac = fakeMac(NOW)
  mac.live(1, { status: 'idle', sessionId: '$(touch x)' })
  mac.live(2, { status: 'idle', sessionId: 'plain-id' })
  mac.run()
  assert.match(mac.commands[0], /plain-id/)
  assert.doesNotMatch(mac.commands[0], /touch/)
})

test('reads running times as ps prints them', () => {
  const mac = fakeMac(NOW)
  assert.equal(mac.elapsedMs('00:07'), 7_000)
  assert.equal(mac.elapsedMs('01:02:03'), 3_723_000)
  assert.equal(mac.elapsedMs('2-00:00:01'), 172_801_000)
})

test('a click opens a desktop session by its link', () => {
  const mac = fakeMac(NOW)
  mac.live(1, { status: 'busy', hostSessionId: 'local_1' })
  mac.live(2, { status: 'busy', hostSessionId: 'local_2?x=1', name: 'Odd' })
  mac.live(3, { status: 'busy', hostSessionId: '/tmp/Other.app', name: 'Path' })
  mac.run()
  mac.click('Session 1')
  assert.throws(() => mac.click('Odd'), /Nothing to click/)
  assert.throws(() => mac.click('Path'), /Nothing to click/)
  assert.deepEqual(mac.opened, ['claude://claude.ai/epitaxy/local_1'])
})

test('a click on a terminal session brings its app forward', () => {
  const mac = fakeMac(NOW)
  mac.live(30, { status: 'waiting' })
  mac.live(40, { status: 'busy' })
  // 30 runs in a shell in a helper without a Dock icon in an editor. 40 runs in tmux.
  mac.ps = ['P 30 20', 'P 20 11', 'P 11 10', 'P 10 1', 'P 40 39', 'P 39 1'].join('\r')
  mac.apps = { 10: { path: '/Applications/Editor.app', policy: 0 }, 11: { path: '/Helper.app', policy: 1 } }
  mac.run()
  mac.click('Session 30')
  assert.deepEqual(mac.opened, ['file:///Applications/Editor.app'])
  assert.throws(() => mac.click('Session 40'), /Nothing to click/)
})

test('notifies only when switched on, and once for each time a session needs you', () => {
  const mac = fakeMac(NOW)
  mac.live(1, { status: 'waiting' })
  mac.run()
  mac.live(2, { status: 'waiting' })
  mac.tick(5)
  assert.deepEqual(mac.notifications, [])

  mac.send('notify', true)
  assert.deepEqual(mac.notifications.splice(0), ['Notifications are on: You hear from Claude Sessions when a session needs you.'])
  mac.tick(5)
  assert.equal(mac.page.notifies, true)
  assert.deepEqual(mac.notifications, [])

  mac.live(3, { status: 'waiting' })
  mac.tick(5)
  mac.tick(5)
  assert.deepEqual(mac.notifications.splice(0), ['Claude needs you: Session 3 (shop)'])

  mac.live(3, { status: 'busy' })
  mac.tick(5)
  mac.live(3, { status: 'waiting' })
  mac.live(4, { status: 'waiting', statusUpdatedAt: NOW })
  mac.tick(5)
  assert.deepEqual(mac.notifications.splice(0), ['2 Claude sessions need you: Session 3, Session 4'])

  mac.send('notify', false)
  mac.live(5, { status: 'waiting' })
  mac.tick(5)
  assert.deepEqual(mac.notifications, [])
})

test('does not notify about sessions that already needed you when the app opened', () => {
  const mac = fakeMac(NOW)
  mac.prefs.notifyWhenNeeded = true
  mac.live(1, { status: 'waiting' })
  mac.run()
  mac.tick(5)
  assert.deepEqual(mac.notifications, [])
})

test('does not notify about a question that was just answered', () => {
  const mac = fakeMac(NOW)
  mac.prefs.notifyWhenNeeded = true
  mac.save('local_1', { standingAsk: {} })
  mac.live(1, { status: 'idle', hostSessionId: 'local_1' })
  mac.run()
  mac.live(1, { status: 'busy', hostSessionId: 'local_1' })
  mac.tick(5)
  mac.now += 1000
  mac.save('local_1', { standingAsk: null })
  mac.live(1, { status: 'idle', hostSessionId: 'local_1' })
  mac.tick(4)
  assert.deepEqual(mac.notifications, [])
  assert.deepEqual(listed(mac).slice(0, 1), ['Finished in the last 10 min'])
})

test('the icon opens and closes the overview, and it is drawn only while it shows', () => {
  const mac = fakeMac(NOW)
  mac.run()
  assert.equal(mac.loaded, mac.pageText)
  assert.equal(mac.popover.isShown, true)
  mac.press()
  assert.equal(mac.popover.isShown, false)
  mac.live(1, { status: 'busy' })
  mac.tick(5)
  assert.deepEqual(listed(mac), [])
  assert.equal(mac.button.title, ' 1')
  mac.press()
  assert.deepEqual(listed(mac), ['Working', 'Session 1  (shop, now)'])
})

test('a press that closes the overview does not open it again', () => {
  const mac = fakeMac(NOW)
  mac.run()
  mac.popover.close // macOS closes it first, and then passes the press on.
  mac.press()
  assert.equal(mac.popover.isShown, false)
  mac.now += 1000
  mac.press()
  assert.equal(mac.popover.isShown, true)
})

test('a right click or a click with Control offers Quit instead', () => {
  const mac = fakeMac(NOW)
  mac.run()
  mac.send('close')
  mac.now += 1000
  mac.press({ type: 3 })
  mac.press({ modifierFlags: 1 << 18 })
  assert.equal(mac.menusShown, 2)
  assert.equal(mac.popover.isShown, false)
  mac.call('quitApp:')
  assert.equal(mac.isQuit, true)
})

test('VoiceOver opens the overview, although it presses with Control and Option', () => {
  const mac = fakeMac(NOW)
  mac.run()
  mac.send('close')
  mac.now += 1000
  mac.press({ type: 10, modifierFlags: 1 << 18 | 1 << 19 })
  assert.equal(mac.menusShown, 0)
  assert.equal(mac.popover.isShown, true)
})

test('closing the overview gives the keyboard back to the app in front', () => {
  const mac = fakeMac(NOW)
  mac.run()
  assert.equal(mac.activated, 0)
  mac.send('close')
  assert.equal(mac.popover.isShown, false)
  assert.equal(mac.activated, 1)
})

test('opens only what is listed, and closes the overview when it does', () => {
  const mac = fakeMac(NOW)
  mac.live(1, { status: 'busy', hostSessionId: 'local_1' })
  mac.live(2, { status: 'busy' })
  mac.run()
  for (const value of ['/Applications/Other.app', 'local_2', 'https://example.com', '', null, undefined, { a: 1 }]) mac.send('open', value)
  mac.send('other', 'local_1')
  mac.call('userContentController:didReceiveScriptMessage:', null, { body: 'text' })
  assert.deepEqual(mac.opened, [])
  assert.equal(mac.popover.isShown, true)
  mac.send('open', 'local_1')
  assert.deepEqual(mac.opened, ['claude://claude.ai/epitaxy/local_1'])
  assert.equal(mac.popover.isShown, false)
})

test('titles reach the page unchanged and cannot end the script they travel in', () => {
  const title = `</script><!-- "'\\ \u2028\u2029 \${x} é 🙂`
  const mac = fakeMac(NOW)
  mac.live(1, { status: 'busy', name: title })
  mac.run()
  assert.equal(mac.page.sessions[0].title, title)
  assert.doesNotMatch(mac.script, /[<\u2028\u2029]/)
})

test('keeps the last list and says so when the sessions cannot be read', () => {
  const mac = fakeMac(NOW)
  mac.live(1, { status: 'waiting' })
  mac.run()
  assert.equal(mac.page.problem, '')
  const { running } = mac
  mac.running = null
  mac.tick(5)
  assert.match(mac.page.problem, /could not be read/)
  assert.deepEqual(listed(mac), ['Needs you', 'Session 1  (shop, now)'])
  mac.running = running
  mac.tick(5)
  assert.equal(mac.page.problem, '')
})

test('the page leads nowhere, and loads again after a reload or when macOS ended its process', () => {
  const mac = fakeMac(NOW)
  const start = navigation => mac.call('webView:didStartProvisionalNavigation:', null, navigation)
  const finish = navigation => mac.call('webView:didFinishNavigation:', null, navigation)
  mac.run()
  const other = { isNil: () => false, isEqual: one => one === other }
  mac.loaded = mac.page = ''
  start(other)
  assert.equal(mac.loaded, mac.pageText)
  // The end of the other load can still arrive, and must not count as the end of ours.
  mac.loaded = ''
  finish(other)
  assert.equal(mac.page, '')
  start(mac.navigation)
  assert.equal(mac.loaded, '')
  finish(mac.navigation)
  assert.notEqual(mac.page, '')

  mac.call('webViewWebContentProcessDidTerminate:')
  assert.equal(mac.loaded, mac.pageText)
})

test('quits from the page', () => {
  const mac = fakeMac(NOW)
  mac.run()
  mac.send('quit')
  assert.equal(mac.isQuit, true)
})
