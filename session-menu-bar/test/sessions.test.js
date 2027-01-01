const assert = require('node:assert/strict')
const { test } = require('node:test')
const { fakeMac, LIVE, SAVED } = require('./fake-mac')

const NOW = Date.parse('2026-12-31T10:00:00Z')
const MIN = 60_000
const HOUR = 60 * MIN
const FOOTER = ['-', 'Notify me when a session needs me', 'Quit Claude Sessions']
const SWITCH = 'Notify me'

// What is listed, without the three lines that are always there.
const listed = mac => {
  assert.deepEqual(mac.titles().slice(-3), FOOTER)
  return mac.titles().slice(0, -3)
}

test('says so when there is nothing to show', () => {
  const mac = fakeMac(NOW)
  mac.run()
  assert.deepEqual(listed(mac), ['Nothing running, and nothing needs you'])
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
  assert.deepEqual(listed(mac), ['Nothing running, and nothing needs you'])
})

test('uses the title from the desktop app, the name of the repository, and shortens long titles', () => {
  const mac = fakeMac(NOW)
  mac.save('local_1', { title: 'x'.repeat(60) })
  mac.live(1, { status: 'busy', hostSessionId: 'local_1', cwd: '/Users/x/projects/shop/.claude/worktrees/w1' })
  mac.run()
  assert.deepEqual(listed(mac), ['Working', 'x'.repeat(49) + '…  (shop, now)'])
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

  mac.click(SWITCH)
  assert.deepEqual(mac.notifications.splice(0), ['Notifications are on: You hear from Claude Sessions when a session needs you.'])
  mac.tick(5)
  assert.equal(mac.menu.find(one => one.title.startsWith(SWITCH)).state, 1)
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

  mac.click(SWITCH)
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

test('quits from the menu', () => {
  const mac = fakeMac(NOW)
  mac.run()
  mac.click('Quit')
  assert.equal(mac.isQuit, true)
})
