// The overview page in a real browser. Skipped where Playwright or its browser isn't installed.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const { after, test } = require('node:test')
const { pathToFileURL } = require('node:url')
const { demo } = require('../view/demo')

const FILE = path.join(__dirname, '../view/overview.html')
const NOW = Date.parse('2026-12-31T10:00:00Z')
const MIN = 60_000

let launched
async function launch() {
  let browsers
  try { browsers = require('playwright') } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error
    return { missing: 'Playwright is not installed, so the overview page was not tested' }
  }
  try { return { browser: await browsers[process.env.BROWSER || 'chromium'].launch() } } catch (error) {
    if (!/Executable doesn't exist/.test(error.message)) throw error
    return { missing: 'Playwright has no browser installed, so the overview page was not tested' }
  }
}
after(async () => (await launched)?.browser?.close())

// Each test gets its own page, which notes what it posts to the app, and must end without an error.
function view(name, options, run = options) {
  test(name, async t => {
    const { browser, missing } = await (launched ||= launch())
    if (missing) return t.skip(missing)
    const context = await browser.newContext({ viewport: { width: 420, height: 690 }, ...(run === options ? {} : options) })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => message.type() === 'error' && errors.push(message.text()))
    await page.addInitScript(() => {
      window.posted = []
      const app = { postMessage: message => window.posted.push(message) }
      Object.defineProperty(window, 'webkit', { value: { messageHandlers: { app } } })
    })
    await page.goto(pathToFileURL(FILE).href)
    try { await run(page, errors) } finally { await context.close() }
    assert.deepEqual(errors, [])
  })
}

const session = (key, fields) => ({
  key, opens: key, group: 'working', title: 'Title ' + key, project: 'project', branch: 'main', where: 'Claude app',
  at: NOW - 5 * MIN, startedAt: NOW - 5 * MIN, question: '', doing: '', model: 'Opus 5.6', contextTokens: 0, commands: [], agents: [], ...fields,
})
const agent = (id, fields) => ({ id, title: 'Agent ' + id, type: 'builder', doing: 'Editing a.js', startedAt: NOW - 3 * MIN, at: NOW, isWorking: true, ...fields })
const show = (page, sessions, more) => page.evaluate(data => render(data), { now: NOW, notifies: true, problem: '', sessions, ...more })
const row = (page, title) => page.locator('.row', { has: page.locator('.toggle', { hasText: new RegExp(title + '$') }) })
const opened = page => page.locator('.row.open .toggle').allTextContents()
const focused = page => page.evaluate(() => document.activeElement.textContent)
const overflow = page => page.evaluate(() => { const list = document.getElementById('list'); return list.scrollHeight - list.clientHeight })
const fits = async page => {
  assert.deepEqual(await page.evaluate(() => [document.documentElement, document.getElementById('list')]
    .map(one => one.scrollWidth - one.clientWidth)), [0, 0], 'nothing is wider than the popover')
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.row *, #fold, header *, footer *')].filter(one => {
    // What is cut off by the element around it is judged by that element.
    const box = one.getBoundingClientRect()
    return box.width && (box.right > innerWidth || box.left < 0) && !one.parentElement.closest('.cut')
  }).map(one => one.className || one.tagName)), [], 'nothing sticks out')
}
const many = Array.from({ length: 30 }, (_, i) => session('s' + i, {
  group: ['needs', 'working', 'background', 'finished'][i % 4], question: 'Question ' + i, doing: 'Something', at: NOW - i * MIN, startedAt: NOW - i * MIN, commands: [{ startedAt: NOW }],
  agents: i % 4 === 1 ? Array.from({ length: 5 }, (_, n) => agent('a' + n)) : [],
}))

test('the security policy names the style and script that are in the page', () => {
  const html = readFileSync(FILE, 'utf8')
  const policy = html.match(/Content-Security-Policy" content="([^"]*)"/)[1]
  for (const tag of ['style', 'script']) {
    const [, inside] = html.match(new RegExp(`<${tag}>([^]*?)</${tag}>`))
    const right = `${tag}-src 'sha256-${createHash('sha256').update(inside).digest('base64')}'`
    assert.ok(policy.includes(right), `put this in the page's Content-Security-Policy: ${right}`)
  }
  assert.match(policy, /^default-src 'none'; /)
  assert.doesNotMatch(policy, /unsafe|https?:|\*/)
})

view('the security policy stops everything that is not part of the page', async (page, errors) => {
  await show(page, [])
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).display), 'flex')
  const blocked = await page.evaluate(async () => {
    const names = []
    document.addEventListener('securitypolicyviolation', event => names.push(event.effectiveDirective))
    const script = document.createElement('script')
    script.textContent = 'window.isHacked = true'
    document.body.append(script)
    await fetch('data:,x').catch(() => {})
    await new Promise(done => setTimeout(done, 50))
    return { names, isHacked: window.isHacked }
  })
  assert.deepEqual(blocked, { names: ['script-src-elem', 'connect-src'], isHacked: undefined })
  // The browser logs both as errors, which is right here.
  assert.ok(errors.splice(0).every(error => /Content Security Policy/.test(error)))
})

view('without sessions, explains what will show up', async page => {
  await show(page, [])
  assert.equal(await page.textContent('#headline'), 'All quiet')
  assert.ok(await page.isVisible('text=Your Claude Code sessions will show up here'))
  assert.equal(await page.locator('section:visible, #axis:visible, #fold:visible').count(), 0)
  await fits(page)
  await show(page, [session('a')])
  assert.ok(!await page.isVisible('#empty'))
  await page.evaluate(() => render({}))
  assert.ok(await page.isVisible('#empty'))
})

view('the made-up sessions: 8 sessions and 20 agents in one view of 420 by 690, without scrolling', async page => {
  await page.evaluate(data => render(data), demo(NOW))
  assert.equal(await page.textContent('#headline'), '20 agents working')
  assert.equal(await page.textContent('#summary'), '8 sessions · 2 need you')
  assert.equal(await page.textContent('#news'), '1 finished since you last looked')
  assert.deepEqual(await page.locator('#axis span').allTextContents(), ['60 min ago', '30', 'now'])
  assert.deepEqual(await page.locator('.toggle').allTextContents(),
    ['Fix login redirect', 'Choose a chart library', 'Add CSV export', 'Write tests for the parser', 'Speed up image loading', 'Migrate to the new router', 'Try the new start page', 'Update the docs'])
  assert.deepEqual(await opened(page), ['Add CSV export'], 'the first that works with agents shows them')
  assert.ok(await overflow(page) <= 0, 'scrolls by ' + await overflow(page))
  const seen = await page.evaluate(() => {
    const isInside = one => { const box = one.getBoundingClientRect(), list = document.getElementById('list').getBoundingClientRect(); return box.height > 0 && box.top >= list.top && box.bottom <= list.bottom + 1 }
    const count = name => [...document.querySelectorAll(name)].filter(isInside).length
    return { rows: count('.row'), agents: count('.row:not(.open) .pips .pip') + count('.row.open .agents li'), over: count('.pips em'), strips: count('.strip') }
  })
  assert.deepEqual(seen, { rows: 8, agents: 20, over: 0, strips: 8 })
  assert.ok(await page.locator('footer').evaluate(one => one.getBoundingClientRect().bottom <= 690))
  await fits(page)
})

view('the limits: how much is used and when each resets, a warning from 80 %, and nothing while unknown', async page => {
  const limits = (session, week) => show(page, [], { limits: { five_hour: session, seven_day: week } })
  const shown = () => page.locator('#limits > *').evaluateAll(all => all.map(one => [one.innerText.replace(/\s+/g, ' '), one.querySelector('i').style.width, one.className, one.title]))
  await limits({ percent: 41.6, resetsAt: NOW + 130 * MIN, at: NOW - 7 * MIN }, { percent: 80, resetsAt: NOW + 75 * 60 * MIN, at: NOW })
  assert.deepEqual(await shown(), [
    ['Session limit 42% used resets in 2 h 10 min', '42%', '', 'As of 7 min ago'],
    ['Weekly limit 80% used resets in 3 days', '80%', 'high', 'As of just now'],
  ])
  await fits(page)
  // After the reset nobody knows how much is used until Claude answers again.
  await limits({ percent: 90, resetsAt: NOW, at: NOW - 60 * MIN }, { percent: 104, resetsAt: NOW + 1000 })
  assert.deepEqual(await shown(), [
    ['Session limit was reset', '0%', '', 'As of 1 h ago'],
    ['Weekly limit 104% used resets in 1 min', '100%', 'high', ''],
  ])
  await limits(undefined, { percent: 5 })
  assert.deepEqual(await shown(), [['Weekly limit 5% used', '5%', '', '']])
  for (const odd of [undefined, null, 'x', {}, { five_hour: null }, { five_hour: { percent: '<b>9' } }]) {
    await show(page, [], { limits: odd })
    assert.equal(await page.isVisible('#limits'), false)
  }
  assert.equal(await page.isVisible('#hint'), false)
  await show(page, [], { limits: null, limitsHint: 'To see your session and weekly limit here, install the Claude Sessions panel.' })
  assert.equal(await page.isVisible('#hint'), true)
  await fits(page)
})

view('posts what is clicked: Answer and Open open the session, the row only its details', async page => {
  await page.evaluate(data => render(data), demo(NOW))
  await page.getByRole('button', { name: 'Answer: Fix login redirect' }).click()
  assert.deepEqual(await opened(page), ['Add CSV export'], 'Answer leaves the details as they are')
  await page.getByRole('button', { name: 'Open: Add CSV export' }).click()
  // All of the head can be clicked, not just the title.
  await row(page, 'Write tests for the parser').locator('.doing').click({ force: true })
  assert.deepEqual(await opened(page), ['Write tests for the parser'])
  await page.getByRole('button', { name: 'Open: Write tests for the parser' }).click()
  await page.getByRole('checkbox').click()
  await page.getByRole('button', { name: 'Quit' }).click()
  assert.deepEqual(await page.evaluate(() => posted), [{ name: 'open', value: 'local_1' }, { name: 'open', value: 'local_3' },
    { name: 'open', value: '/Applications/Terminal.app' }, { name: 'notify', value: false }, { name: 'quit', value: undefined }])
})

view('one session, in the right words', async page => {
  const words = () => page.locator('header').evaluate(one => [one.querySelector('h1').textContent, one.querySelector('p').textContent])
  await show(page, [session('a')])
  assert.deepEqual(await words(), ['1 agent working', '1 session'])
  await show(page, [session('a', { group: 'needs' })])
  assert.deepEqual(await words(), ['1 session needs you', 'No agents are working.'])
  assert.equal(await page.locator('.l2').innerText(), 'Waiting for your reply\nAnswer')
  await show(page, [session('a', { group: 'background' })])
  assert.deepEqual(await words(), ['All quiet', '1 session left something running in the background.'])
  assert.deepEqual(await page.locator('.facts span').allTextContents(), ['project'])
  await show(page, [session('a', { group: 'background', commands: [{}, {}] })])
  assert.deepEqual(await page.locator('.facts span').allTextContents(), ['2 commands running', 'project'])
  await show(page, [session('a', { group: 'finished' })])
  assert.deepEqual(await words(), ['All quiet', 'Nothing is running, and nothing needs you.'])
})

view('says how long in plain words', async page => {
  const time = async (group, ago) => {
    await show(page, [session('a', { group, at: ago && NOW - ago, startedAt: ago && NOW - ago })])
    return page.locator('.head .time').textContent()
  }
  for (const [ago, working, finished] of [
    [1, 'just started', 'just now'], [-MIN, 'just started', 'just now'], [34 * MIN, '34 min', '34 min ago'], [60 * MIN, '1 h', '1 h ago'],
    [95 * MIN, '1 h 35 min', '1 h ago'], [24 * 60 * MIN, '1 day', '1 day ago'], [50 * 60 * MIN, '2 days', '2 days ago'], [0, '', ''],
  ]) assert.deepEqual([await time('working', ago), await time('finished', ago)], [working, finished])
})

view('what needs you comes first: the one that holds the most agents, then the one that waits longest', async page => {
  await show(page, [
    session('finished', { group: 'finished' }), session('background', { group: 'background' }), session('old', { startedAt: NOW - 50 * MIN }), session('young', { startedAt: NOW - 2 * MIN }),
    session('waits 3', { group: 'needs', at: NOW - 3 * MIN }), session('waits 30', { group: 'needs', at: NOW - 30 * MIN }),
    session('holds 1', { group: 'needs', at: NOW - MIN, agents: [agent('a'), agent('b', { isWorking: false }), agent('c', { isWorking: false })] }),
    session('holds 2', { group: 'needs', at: NOW, agents: [agent('a'), agent('b')] }),
  ])
  assert.deepEqual(await page.locator('.toggle').allTextContents(), ['holds 2', 'holds 1', 'waits 30', 'waits 3', 'young', 'old', 'background', 'finished'].map(key => 'Title ' + key))
  assert.deepEqual(await page.locator('section > h2').allTextContents(), ['Needs you', 'Working', 'Finished since you last looked', 'Still running in the background', 'Finished in the last hour'])
  assert.ok(await page.locator('section > h2').first().evaluate(one => one.offsetWidth <= 1 && one.offsetHeight <= 1), 'the headings are for screen readers alone')
})

view('30 sessions with 48 agents: one line for each that works, the quiet ones behind a button, and the rest scrolls', async page => {
  await show(page, many)
  assert.equal(await page.textContent('#headline'), '48 agents working')
  assert.equal(await page.locator('.row:visible').count(), 16)
  assert.equal(await page.locator('.working .l2:visible').count(), 0)
  assert.deepEqual(await opened(page), [], 'nothing opens by itself when not all fits')
  const fold = page.getByRole('button', { name: '14 quiet sessions' })
  assert.equal(await fold.getAttribute('aria-expanded'), 'false')
  await fold.click()
  assert.equal(await page.locator('.row:visible').count(), 30)
  await show(page, many)
  assert.equal(await fold.getAttribute('aria-expanded'), 'true')
  assert.equal(await page.locator('.row:visible').count(), 30)
  await fits(page)
  assert.ok(await overflow(page) > 0)
  assert.ok(await page.evaluate(() => document.getElementById('list').clientHeight > 300), 'the list keeps most of the room')
  assert.ok(await page.locator('footer').evaluate(one => one.getBoundingClientRect().bottom <= 690))
  // One that warns keeps its second line, and so does the one that is open.
  await show(page, many.map((one, i) => (i === 1 ? { ...one, trouble: 'The last 3 steps failed' } : one)))
  assert.deepEqual(await page.locator('.working .l2:visible').allInnerTexts(), ['The last 3 steps failed'])
  await row(page, 'Title s5').locator('.toggle').click()
  assert.equal(await row(page, 'Title s5').locator('.l2').innerText(), 'Something')
  // Below 10 there is no button.
  await show(page, many.slice(0, 9))
  assert.equal(await page.locator('#fold:visible').count(), 0)
  assert.equal(await page.locator('.row:visible').count(), 9)
})

view('one row shows its details at a time, and stays as you left it', async page => {
  const sessions = [session('a', { agents: [agent('x')], startedAt: NOW - 9 * MIN }), session('b', { agents: [agent('y')] }), session('c', { group: 'finished' }), session('d', { group: 'needs' })]
  await show(page, sessions)
  assert.deepEqual(await opened(page), ['Title b'], 'the first that works with agents')
  const toggle = key => row(page, 'Title ' + key).locator('.toggle')
  assert.deepEqual([await toggle('b').getAttribute('aria-expanded'), await toggle('a').getAttribute('aria-expanded')], ['true', 'false'])
  assert.equal(await toggle('b').evaluate(one => document.getElementById(one.getAttribute('aria-controls')).checkVisibility()), true)
  assert.equal(await toggle('a').evaluate(one => document.getElementById(one.getAttribute('aria-controls')).checkVisibility()), false)
  await toggle('c').click()
  assert.deepEqual(await opened(page), ['Title c'])
  await show(page, [session('new'), ...sessions].reverse(), { now: NOW + 5000 })
  assert.deepEqual(await opened(page), ['Title c'], 'remembered')
  await toggle('c').click()
  assert.deepEqual(await opened(page), [])
  await show(page, sessions)
  assert.deepEqual(await opened(page), [], 'closed stays closed')
  // The pips make way for the agents themselves.
  assert.ok(await row(page, 'Title a').locator('.pips').isVisible())
  await toggle('a').click()
  assert.ok(!await row(page, 'Title a').locator('.pips').isVisible())
  assert.equal(await row(page, 'Title a').locator('.agents li').count(), 1)
})

view('the details: what you asked, what Claude said, the agents, where it runs, and a button to open it', async page => {
  const long = 'Word after word. '.repeat(60)
  await show(page, [session('a', { asked: long, said: long, agents: [agent('x'), agent('y', { isWorking: false, said: 'Found 14' })], where: 'Terminal' }), session('b', { opens: '', branch: '', model: '' })])
  const details = row(page, 'Title a').locator('.details')
  assert.match(await details.innerText(), /^You asked ?Word after[^]*\nClaude said ?Word after[^]*\nAgent x\nbuilder · Editing a.js\n3 min\nAgent y\nbuilder · Found 14\ndone\nmain · Opus 5.6 · Terminal\nOpen$/)
  for (const one of await details.locator('p').all()) {
    const lines = await one.evaluate(one => one.clientHeight / parseFloat(getComputedStyle(one).lineHeight))
    assert.ok(lines > 2.5 && lines < 3.5, lines + ' lines')
  }
  await row(page, 'Title b').locator('.toggle').click()
  assert.equal(await row(page, 'Title b').locator('.details').innerText(), 'Claude app', 'nothing to open, so no button, and no words about what is missing')
})

view('a session or an agent that has been quiet for over 5 minutes says so in place of its time', async page => {
  const times = () => page.locator('.time:visible').evaluateAll(all => all.map(one => [one.textContent, one.classList.contains('warn')]))
  await show(page, [session('a', { lastAt: NOW - 9 * MIN - 30000 })])
  assert.deepEqual(await times(), [['quiet 9 min', true]])
  await show(page, [session('a', { lastAt: NOW - 5 * MIN })])
  assert.deepEqual(await times(), [['5 min', false]])
  await show(page, [session('a')])
  assert.deepEqual(await times(), [['5 min', false]], 'unknown is not quiet')
  for (const group of ['needs', 'background', 'finished']) {
    await show(page, [session('a', { group, lastAt: NOW - 9 * MIN })])
    assert.equal((await times())[0][1], false, group)
  }
  // A session isn't quiet while its agents work, but each of them can be.
  await show(page, [session('a', { lastAt: NOW - 9 * MIN, agents: [agent('x', { at: NOW - 70 * MIN }), agent('y', { at: NOW - 4 * MIN }), agent('z', { isWorking: false, at: NOW - 30 * MIN })] }), session('b'), session('c'), session('d')])
  assert.deepEqual(await times(), [['5 min', false], ['quiet 1 h 10 min', true], ['3 min', false], ['done', false], ['5 min', false], ['5 min', false], ['5 min', false]])
  await row(page, 'Title a').locator('.toggle').click()
  assert.deepEqual(await row(page, 'Title a').locator('.pips .pip').evaluateAll(all => all.map(one => one.className)), ['pip warn', 'pip working', 'pip done'])
  assert.equal(await row(page, 'Title a').locator('.pips').getAttribute('aria-label'), '1 agent working, 1 in trouble, 1 done')
})

view('trouble takes the place of what a session or an agent does', async page => {
  const trouble = 'The last 3 steps failed'
  await show(page, [
    session('a', { doing: 'Editing', trouble }), session('b', { doing: 'Editing', agents: [agent('x', { trouble }), agent('y', { isWorking: false, trouble })] }),
    session('c', { group: 'needs', question: 'Well?', trouble }), session('d', { group: 'finished', trouble }),
  ])
  assert.deepEqual(await page.locator('.doing:visible').evaluateAll(all => all.map(one => [one.textContent, one.classList.contains('warn')])), [['Well?', false], [trouble, true], ['Editing', false]])
  assert.deepEqual(await opened(page), ['Title b'])
  assert.deepEqual(await page.locator('.agents .about').evaluateAll(all => all.map(one => [one.textContent, one.classList.contains('warn')])), [[trouble, true], ['builder', false]])
  assert.deepEqual(await page.getByRole('img', { name: 'In trouble' }).evaluateAll(all => all.map(one => one.className)), ['pip warn'])
  // Amber, and another shape than the round ones.
  const shapes = await page.locator('.agents .pip').evaluateAll(all => all.map(one => { const style = getComputedStyle(one); return [style.borderRadius, style.transform !== 'none', style.backgroundColor] }))
  assert.deepEqual(shapes.map(shape => shape.slice(0, 2)), [['1px', true], ['50%', false]])
  assert.notEqual(shapes[0][2], shapes[1][2])
})

view('the keyboard: up and down move, right and left open and close, Enter opens the session', async page => {
  await show(page, [session('a', { group: 'needs' }), session('b'), session('c', { group: 'finished', opens: '' }), session('d', { group: 'background' })])
  await page.keyboard.press('ArrowRight')
  assert.deepEqual(await opened(page), [], 'no row has the focus yet')
  await page.keyboard.press('ArrowDown')
  assert.equal(await focused(page), 'Title a')
  await page.keyboard.press('ArrowRight')
  assert.deepEqual(await opened(page), ['Title a'])
  await page.keyboard.press('ArrowLeft')
  assert.deepEqual(await opened(page), [])
  for (const title of ['Title b', 'Title d', 'Title c', 'Title c']) {
    await page.keyboard.press('ArrowDown')
    assert.equal(await focused(page), title)
  }
  await page.keyboard.press('ArrowUp')
  assert.equal(await focused(page), 'Title d')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  assert.deepEqual(await opened(page), ['Title d'])
  assert.equal(await focused(page), 'Title d')
  await page.keyboard.press('Enter')
  assert.deepEqual(await opened(page), ['Title d'], 'Enter leaves the details as they are')
  // Tab works as ever: into the details, from where left closes them and returns to the row.
  await page.keyboard.press('Tab')
  assert.equal(await page.evaluate(() => document.activeElement.ariaLabel), 'Open: Title d')
  await page.keyboard.press('ArrowLeft')
  assert.deepEqual(await opened(page), [])
  assert.equal(await focused(page), 'Title d')
  await page.keyboard.press('Space')
  assert.deepEqual(await opened(page), ['Title d'])
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Tab')
  assert.equal(await page.evaluate(() => document.activeElement.ariaLabel), 'Answer: Title a')
  await page.keyboard.press('Enter')
  assert.deepEqual(await page.evaluate(() => posted), [{ name: 'open', value: 'd' }, { name: 'open', value: 'a' }])
  // In the footer the keys are left alone, and nothing on screen explains keys.
  await page.getByRole('checkbox').focus()
  await page.keyboard.press('ArrowUp')
  assert.ok(await page.getByRole('checkbox').evaluate(one => one === document.activeElement))
  assert.equal(await page.locator('kbd').count(), 0)
})

view('the keyboard reaches the button for the quiet sessions too', async page => {
  await show(page, many)
  await page.keyboard.press('ArrowUp')
  assert.equal(await focused(page), '14 quiet sessions')
  await page.keyboard.press('ArrowRight')
  assert.equal(await page.locator('.row:visible').count(), 30)
  assert.equal(await focused(page), '14 quiet sessions')
  await page.keyboard.press('ArrowDown')
  assert.equal(await focused(page), 'Title s2')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowLeft')
  assert.equal(await page.locator('.row:visible').count(), 16)
})

view('a strip shows what each session was in the last 60 minutes', async page => {
  const bars = key => row(page, 'Title ' + key).locator('.strip i').evaluateAll(all => all.map(one => [one.className, Math.round(parseFloat(one.style.left)), Math.round(parseFloat(one.style.width))]))
  const label = key => row(page, 'Title ' + key).getByRole('img', { name: /^In the last hour/ }).getAttribute('aria-label')
  const history = (...steps) => steps.map(([group, minutes]) => ({ group, at: NOW - minutes * MIN }))
  await show(page, [
    session('a', { history: history(['working', 90], ['needs', 45], ['finished', 30], ['background', 24], ['working', 6]) }),
    session('b', { startedAt: NOW - 15 * MIN }), session('c', { startedAt: NOW - 600 * MIN }), session('d', { group: 'finished' }), session('e', { group: 'needs', history: 'odd' }),
    session('f', { group: 'finished', history: [null, {}, { group: 'working' }, { group: '<b>', at: NOW - 3 * MIN }, { group: 'working', at: NOW + 9 * MIN }] }),
  ])
  assert.deepEqual(await bars('a'), [['working', 0, 25], ['needs', 25, 25], ['idle', 50, 10], ['idle', 60, 30], ['working', 90, 10]])
  assert.equal(await label('a'), 'In the last hour: worked 21 min, waited for you 15 min, rested 24 min')
  assert.deepEqual(await bars('b'), [['working', 75, 25]])
  assert.deepEqual(await bars('c'), [['working', 0, 100]])
  assert.deepEqual(await bars('f'), [['idle', 95, 5]])
  assert.deepEqual([await row(page, 'Title d').locator('.strip').isVisible(), await row(page, 'Title e').locator('.strip').isVisible()], [false, false])
  // The bars are where they say: the strip is as wide as the axis above, from 60 min ago to now.
  const places = await page.evaluate(() => {
    const [strip, axis] = [document.querySelector('.strip:not([hidden])'), document.getElementById('axis')].map(one => one.getBoundingClientRect())
    const bar = document.querySelector('.strip:not([hidden]) i:last-child').getBoundingClientRect()
    return [strip.left - axis.left, strip.right - axis.right, Math.round((bar.left - strip.left) / strip.width * 100), Math.round(bar.right - strip.right) || 0]
  })
  assert.deepEqual(places, [0, 0, 90, 0])
  // Later the same history has moved to the left.
  await show(page, [session('a', { history: history(['working', 90], ['needs', 45]) })], { now: NOW + 15 * MIN })
  assert.deepEqual(await bars('a'), [['working', 0, 0], ['needs', 0, 100]].slice(1))
})

view('what finished since you last looked stands out', async page => {
  const sessions = [session('a', { group: 'finished', at: NOW - 2 * MIN, said: 'All 12 tests pass.' }), session('b', { group: 'finished', at: NOW - 8 * MIN, said: 'Done.' }), session('c', { at: NOW }), session('d'), session('e')]
  await show(page, sessions, { lookedAt: NOW - 5 * MIN })
  assert.equal(await page.locator('#news').innerText(), '1 finished since you last looked')
  assert.deepEqual(await page.locator('.row.new .toggle').allTextContents(), ['Title a'])
  assert.deepEqual(await page.locator('.finished .l2:visible').allInnerTexts(), ['All 12 tests pass.'])
  assert.equal(await row(page, 'Title a').getByRole('img', { name: 'Finished, new' }).count(), 1)
  await show(page, sessions, { lookedAt: NOW - 60 * MIN })
  assert.equal(await page.locator('#news').innerText(), '2 finished since you last looked')
  for (const lookedAt of [NOW, 0, undefined]) {
    await show(page, sessions, { lookedAt })
    assert.deepEqual([await page.locator('#news').isVisible(), await page.locator('.row.new, .finished .l2:visible').count()], [false, 0])
  }
})

view('with 10 or more sessions, what finished since you last looked is not hidden behind the button', async page => {
  const shown = () => page.locator('.background:visible .toggle, .finished:visible .toggle').allTextContents()
  await show(page, many, { lookedAt: NOW - 5 * MIN })
  assert.equal(await page.locator('#news').innerText(), '1 finished since you last looked')
  assert.deepEqual(await shown(), ['Title s3'])
  const fold = page.getByRole('button', { name: '13 quiet sessions' })
  assert.ok((await row(page, 'Title s3').boundingBox()).y < (await fold.boundingBox()).y)
  await fold.click()
  assert.equal((await shown()).length, 14)
  // When all that is quiet is new, there is nothing to hide.
  await show(page, many.filter(one => one.group !== 'background'), { lookedAt: NOW - 60 * MIN })
  assert.equal(await page.locator('#fold:visible').count(), 0)
  assert.equal((await shown()).length, 7)
})

view('what opened by itself stays open while you look', async page => {
  const a = session('a', { agents: [agent('x')], startedAt: NOW - 9 * MIN }), b = session('b', { agents: [agent('y')] })
  const others = [session('c', { group: 'finished' }), session('d', { group: 'needs' })]
  await show(page, [a, ...others], { lookedAt: 1 })
  assert.deepEqual(await opened(page), ['Title a'])
  await show(page, [a, b, ...others], { lookedAt: 1 })
  assert.deepEqual(await opened(page), ['Title a'], 'also when a younger one gets agents')
  await show(page, [{ ...a, agents: [] }, b, ...others], { lookedAt: 1 })
  assert.deepEqual(await opened(page), ['Title a'], 'also when its agents are gone')
  const more = Array.from({ length: 8 }, (_, i) => agent('m' + i)), rows = Array.from({ length: 5 }, (_, i) => session('e' + i, { doing: 'Something' }))
  await show(page, [{ ...a, agents: more }, b, ...others, ...rows], { lookedAt: 1 })
  assert.ok(await overflow(page) > 0)
  assert.deepEqual(await opened(page), ['Title a'], 'also when not all fits any more')
  await show(page, [a, b, ...others], { lookedAt: 2 })
  assert.deepEqual(await opened(page), ['Title b'], 'chosen again when you look the next time')
})

view('12 agents in a session: those at work come first, the rest opens and stays open', async page => {
  const agents = Array.from({ length: 12 }, (_, i) => agent('a' + i, { isWorking: i > 8, startedAt: NOW - i * MIN, at: NOW - i * MIN }))
  const titles = () => page.locator('.agents li > .cut:first-of-type').allTextContents()
  await show(page, [session('a', { agents })])
  assert.deepEqual(await titles(), ['Agent a11', 'Agent a10', 'Agent a9', 'Agent a0', 'Agent a1', 'Agent a2', 'Agent a3', 'Agent a4'])
  const more = page.locator('.more')
  assert.equal(await more.textContent(), 'Show 4 more')
  assert.equal(await more.getAttribute('aria-expanded'), 'false')
  await more.click()
  assert.equal((await titles()).length, 12)
  await show(page, [session('b'), session('a', { agents })])
  assert.equal((await titles()).length, 12)
  const shown = page.locator('.more:visible')
  assert.equal(await shown.getAttribute('aria-expanded'), 'true')
  assert.ok(await shown.evaluate(one => one === document.activeElement))
  await shown.click()
  assert.equal((await titles()).length, 8)
  await show(page, [session('a', { agents: agents.slice(0, 8) })])
  assert.equal((await titles()).length, 8)
  assert.equal(await page.locator('.more:visible').count(), 0)
  // Closed, a pip for each of the first 8 and a number for the rest.
  await show(page, [session('a', { agents }), session('b'), session('c'), session('d')])
  await row(page, 'Title a').locator('.toggle').click()
  assert.equal(await page.locator('.pips .pip').count(), 8)
  assert.equal(await row(page, 'Title a').locator('.pips').innerText(), '+4')
})

view('agents that are done show while their session works or waits for you', async page => {
  const agents = [agent('a'), agent('b', { isWorking: false })]
  for (const [group, count] of [['working', 2], ['needs', 2], ['background', 1], ['finished', 1]]) {
    await show(page, [session('a', { group, agents })])
    assert.equal(await page.locator('.agents li').count(), count, group)
    assert.equal(await page.locator('.pips .pip').count(), count, group)
  }
})

view('very long texts stay inside', async page => {
  const long = 'unbroken_'.repeat(70), words = 'Should old links keep working? '.repeat(20)
  const sessions = [
    session('a', { group: 'needs', title: long, question: words, project: long, branch: long, asked: long, said: words }),
    session('b', { group: 'needs', title: words, question: long, branch: long, where: 'Terminal' }),
    session('c', { title: long, doing: long, trouble: long, project: long, model: long, where: long, asked: words, said: long, agents: [agent('a', { title: long, type: long, doing: long }), agent('b', { title: words, trouble: words, at: 1 })] }),
    session('d', { group: 'finished', title: long, branch: long, said: long, at: NOW }), session('e', { group: 'background', title: words, project: words, commands: [{}] }),
  ]
  await show(page, sessions, { problem: long, lookedAt: 1 })
  await fits(page)
  for (const i of sessions.keys()) {
    await page.locator('.toggle').nth(i).click()
    assert.equal(await page.locator('.row.open').count(), 1)
    await fits(page)
    // Closed or open, each part keeps to its few lines.
    const high = await page.locator('.head, .details p, .agents li').evaluateAll(all => all.map(one => Math.round(one.offsetHeight)).filter(height => height > 100))
    assert.deepEqual(high, [])
  }
  // A long title leaves the time and the button in view.
  assert.deepEqual(await page.locator('.head .time:visible, .answer:visible').evaluateAll(all => all.filter(one => one.scrollWidth > one.clientWidth).length), 0)
})

view('missing fields leave no trace', async page => {
  await page.evaluate(() => render({ sessions: [
    null, {}, { group: 'needs' }, { group: 'working', agents: [{}, null, { isWorking: true }] }, { group: 'working', key: null, title: null, agents: null, history: [{}] },
    { group: 'finished', key: 'same', title: 7 }, { group: 'finished', key: 'same' },
  ] }))
  assert.deepEqual(await page.locator('.toggle').allTextContents(), ['Untitled session', 'Untitled session', 'Untitled session', '7', 'Untitled session'])
  for (const toggle of await page.locator('.toggle').all()) {
    await toggle.click()
    const body = await page.locator('body').innerText()
    assert.doesNotMatch(body, /undefined|null|NaN|\[object|·\s*(\n|$)|(You asked|Claude said)\s*(\n|$)/)
  }
  assert.equal(await page.locator('.answer:visible, .go:visible, .strip:visible').count(), 0, 'nothing to open, so no button for it')
  await fits(page)
})

view('HTML in any text is shown as text', async page => {
  const html = '<img src=x onerror="window.isHacked=true"><b>bold</b>'
  await show(page, [
    session('a', { group: 'needs', title: html, question: html, project: html, branch: html, where: html, model: html, asked: html, said: html }),
    session('b', { title: html, doing: html, asked: html, said: html, history: [{ group: html, at: NOW - MIN }], agents: [agent('a', { title: html, type: html, doing: html }), agent('b', { trouble: html }), agent('c', { isWorking: false, said: html })] }),
    session('c', { trouble: html }), session('d', { group: 'finished', said: html, at: NOW }),
  ], { problem: html, lookedAt: 1 })
  assert.equal(await page.locator('#list img, .row b').count(), 0)
  const places = ['#problem', '.needs .doing', '.needs .toggle', '.needs .facts span', '.working .doing >> nth=0', '.working .doing >> nth=1', '.finished .doing',
    '.working .details p span >> nth=1', '.working .details p span >> nth=3', '.agents .cut >> nth=0', '.agents .about >> nth=1']
  for (const place of places) assert.equal(await page.locator(place).textContent(), html, place)
  assert.equal(await page.locator('.agents .about >> nth=0').textContent(), html + ' · ' + html)
  assert.equal(await page.locator('.agents .about >> nth=2').textContent(), 'builder · ' + html)
  assert.equal(await page.locator('.working .meta >> nth=0').textContent(), 'main · Opus 5.6 · Claude app')
  await page.locator('.needs .toggle').click()
  assert.equal(await page.locator('.needs .meta').textContent(), [html, html, html].join(' · '))
  assert.equal(await page.evaluate(() => window.isHacked), undefined)
})

view('rendering again keeps elements, focus, hover, scroll position, the open row and the lights', async page => {
  await show(page, many)
  const target = row(page, 'Title s13')
  await target.locator('.toggle').click()
  await row(page, 'Title s29').scrollIntoViewIfNeeded().catch(() => {})
  await target.scrollIntoViewIfNeeded()
  await page.evaluate(() => { document.getElementById('list').scrollTop += 40 })
  await target.locator('.head').hover()
  await target.locator('.toggle').focus()
  await page.waitForTimeout(300)
  const before = await page.evaluate(() => {
    window.elements = [...document.querySelectorAll('.row, .agents li, .pip, .light, .strip i')]
    window.breathing = document.getAnimations().map(one => [one, one.currentTime])
    return { top: document.getElementById('list').scrollTop, y: document.activeElement.getBoundingClientRect().top, animations: breathing.length }
  })
  assert.ok(before.top > 0)
  assert.ok(before.animations > 40)
  // What collect.js does all the time: the most active session comes first.
  await show(page, [...many].reverse().map(one => ({ ...one, doing: 'Something else' })), { now: NOW + 5000 })
  const same = await page.evaluate(() => ({
    isSame: elements.every(one => one.isConnected) && elements.length === document.querySelectorAll('.row, .agents li, .pip, .light, .strip i').length,
    top: document.getElementById('list').scrollTop,
    focused: document.activeElement.textContent,
    hovered: document.querySelector('.row:hover').one.key,
    isBreathing: breathing.every(([one, at]) => one.playState === 'running' && one.currentTime >= at),
  }))
  assert.deepEqual(same, { isSame: true, top: before.top, focused: 'Title s13', hovered: 's13', isBreathing: true })
  assert.deepEqual(await opened(page), ['Title s13'])
  // New sessions above push nothing away.
  await show(page, [session('new1', { group: 'needs' }), session('new2', { group: 'needs' }), ...many])
  const y = await page.evaluate(() => document.activeElement.getBoundingClientRect().top)
  assert.ok(Math.abs(y - before.y) < 1, `moved by ${y - before.y}`)
})

view('a session keeps the focus and its details when it moves to another group', async page => {
  await show(page, [session('a', { agents: [agent('x')] }), session('b'), session('c'), session('d')])
  await row(page, 'Title a').locator('.toggle').focus()
  await show(page, [session('a', { group: 'needs', question: 'Well?', agents: [agent('x')] }), session('b'), session('c'), session('d')])
  assert.equal(await focused(page), 'Title a')
  assert.equal(await page.evaluate(() => document.activeElement.closest('section').firstChild.textContent), 'Needs you')
  assert.deepEqual(await opened(page), [], 'what opened by itself closes when the session no longer works')
  // At the top, a session that needs you comes into view.
  assert.equal(await page.evaluate(() => document.getElementById('list').scrollTop), 0)
})

view('a light that moves, or a new one, breathes along with the others', async page => {
  const agents = [agent('x'), agent('y')]
  await show(page, [session('a', { agents }), session('b'), session('d'), session('e')])
  await page.waitForTimeout(100)
  await show(page, [session('a', { group: 'needs', agents }), session('b'), session('c'), session('d'), session('e')])
  const times = await page.evaluate(() => document.getAnimations().map(one => one.currentTime))
  assert.equal(times.length, 6)
  assert.equal(new Set(times).size, 1, times.join())
})

view('a screen reader hears the headline only when it changes', async page => {
  await show(page, many)
  await page.evaluate(() => {
    window.changes = 0
    const region = document.querySelector('[aria-live=polite]')
    new MutationObserver(() => changes++).observe(region, { childList: true, characterData: true, attributes: true, subtree: true })
  })
  await show(page, many.map(one => ({ ...one, doing: 'Something else' })), { now: NOW + 60 * MIN })
  assert.equal(await page.evaluate(() => changes), 0)
  await show(page, many.slice(1))
  assert.equal(await page.evaluate(() => changes), 1)
})

view('nothing changes in the page when nothing changed in the sessions', async page => {
  await page.evaluate(data => render(data), demo(NOW))
  await page.evaluate(() => {
    window.changes = []
    new MutationObserver(all => changes.push(...all.map(one => one.type + ' ' + (one.attributeName || '') + ' ' + one.target.className))).observe(document.body, { childList: true, characterData: true, attributes: true, subtree: true })
  })
  await page.evaluate(data => render(data), demo(NOW))
  await page.evaluate(() => new Promise(done => setTimeout(done)))
  assert.deepEqual(await page.evaluate(() => changes), [])
})

view('what is cut off can be read in full under the pointer, and only there', async page => {
  const long = 'Rewrite the whole checkout so that it works with the new payment provider and the old one'
  const doing = 'Reading every file of the payment module, one after the other, to find where the old provider is called'
  const about = 'Looking through all of the templates for the old button, which takes longer than expected today'
  await show(page, [
    session('a', { title: long, doing, agents: [agent('1', { title: 'Agent with a rather long name that has no room', doing: about })] }),
    session('b', { title: 'Short', doing: 'Editing a.js' }),
    ...['c', 'd', 'e', 'f'].map(key => session(key)),
  ])
  await page.evaluate(() => {
    window.changes = []
    new MutationObserver(all => changes.push(...all.map(one => one.attributeName))).observe(document.body, { attributes: true, subtree: true })
  })
  await page.evaluate(() => render(last))
  assert.equal(await page.locator('[title]').count(), 0, 'no title without the pointer')
  const cut = row(page, long).locator('.toggle')
  assert.ok(await cut.evaluate(one => one.scrollWidth > one.clientWidth), 'the title is cut')
  await cut.hover()
  assert.equal((await cut.getAttribute('title')).split('\n')[0], long)
  await row(page, 'Short').locator('.toggle').hover()
  assert.equal(await page.locator('[title]').count(), 0, 'nothing is cut here, and the title is gone where the pointer was')
  await row(page, 'Short').locator('.toggle').click()
  assert.ok(await row(page, long).locator('.doing').evaluate(one => one.scrollWidth > one.clientWidth), 'closed, the line is cut')
  await cut.hover()
  assert.deepEqual((await cut.getAttribute('title')).split('\n').filter(one => one === long || one === doing), [long, doing], 'the head is one target, so its title has the cut line too')
  await cut.click()
  const line = row(page, long).locator('.agents .about')
  await line.hover()
  assert.equal(await line.getAttribute('title'), 'builder · ' + about)
  await page.mouse.move(0, 0)
  await page.evaluate(() => { changes.length = 0; render(last) })
  await page.evaluate(() => new Promise(done => setTimeout(done)))
  assert.deepEqual(await page.evaluate(() => changes), [], 'a render sets no title')
  assert.equal(await page.locator('[title]').count(), 0)
})

view('has headings, named buttons, and a name for each light, pip and strip', async page => {
  await page.evaluate(data => render(data), demo(NOW))
  const all = await page.locator('body').ariaSnapshot()
  assert.match(all, /heading "20 agents working" \[level=1\][^]*heading "Needs you" \[level=2\][^]*img "Needs you"[^]*heading "Fix login redirect" \[level=3\][^]*button "Fix login redirect"[^]*img "2 agents working, 1 done"[^]*button "Answer: Fix login redirect"[^]*img "In the last hour: worked 35 min, waited for you 2 min, rested 3 min"/)
  assert.match(all, /heading "Working" \[level=2\][^]*button "Add CSV export" \[expanded\][^]*list "Agents"[^]*img "Working"[^]*img "Finished"[^]*button "Open: Add CSV export"[^]*img "5 agents working, 1 in trouble, 2 done"[^]*img "Finished, new"/)
  assert.doesNotMatch(all, /60 min ago/, 'the axis is for the eye, each strip says it in words')
  const button = page.getByRole('button', { name: 'Fix login redirect', exact: true })
  assert.match(await button.evaluate(one => document.getElementById(one.getAttribute('aria-describedby')).textContent), /^Should old links/)
  await page.keyboard.press('Tab')
  assert.ok(await button.evaluate(one => one === document.activeElement && getComputedStyle(one, '::after').outlineStyle === 'solid'))
  await page.keyboard.press('Enter')
  assert.equal(await page.evaluate(() => posted[0].value), 'local_1')
})

// A dot has no text, so it needs 3:1 against what is next to it, on the plain, the pointed-at and the open row.
for (const colorScheme of ['light', 'dark']) view('the pip of a finished agent has enough contrast and is calmer than one at work, ' + colorScheme, { colorScheme }, async page => {
  const agents = [agent('1', { isWorking: false, said: 'Done' }), agent('2')]
  await show(page, [session('a', { agents }), session('b', { agents, group: 'needs', question: 'Which one?' }), session('c', { agents })])
  const measure = () => page.evaluate(() => {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    const paint = colors => {
      canvas.clearRect(0, 0, 1, 1)
      for (const color of colors) { canvas.fillStyle = color; canvas.fillRect(0, 0, 1, 1) }
      return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3)
    }
    const light = rgb => rgb.map(v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0)
    const ink = getComputedStyle(document.body).color.replace('rgb(', 'rgba(').replace(')', ', .05)')
    const found = []
    for (const one of document.querySelectorAll('.pip.done, .pip.working')) {
      if (!one.checkVisibility()) continue
      const grounds = []
      for (let up = one.parentElement; up; up = up.parentElement) grounds.unshift(getComputedStyle(up).backgroundColor)
      const { backgroundColor, opacity } = getComputedStyle(one)
      const own = backgroundColor.replace('rgb(', 'rgba(').replace(')', `, ${one.classList.contains('done') ? opacity : 1})`)
      // In the head the pointer lays its color over the ground and the pip alike.
      for (const over of one.closest('.head') ? [[], [ink]] : [[]]) {
        const [a, b] = [light(paint([...grounds, ...over])), light(paint([...grounds, own, ...over]))]
        found.push({ kind: one.className, where: one.closest('.row').className + (one.closest('.head') ? ' head' : '') + (over.length ? ' hover' : ''), contrast: (Math.max(a, b) + .05) / (Math.min(a, b) + .05) })
      }
    }
    return found
  })
  const found = [...await measure()]
  await row(page, 'Title b').locator('.toggle').click()
  found.push(...await measure())
  const done = found.filter(one => one.kind === 'pip done'), wheres = new Set(done.map(one => one.where))
  for (const where of ['row working head', 'row working head hover', 'row working open', 'row needs head', 'row needs head hover', 'row needs open']) assert.ok(wheres.has(where), 'measured on: ' + where)
  for (const one of done) {
    assert.ok(one.contrast >= 3, `${one.where}: ${one.contrast.toFixed(2)}`)
    const working = found.find(other => other.kind === 'pip working' && other.where === one.where)
    assert.ok(one.contrast < working.contrast, `${one.where}: calmer than ${working.contrast.toFixed(2)}`)
  }
  console.log(colorScheme, 'done pips:', Math.min(...done.map(one => one.contrast)).toFixed(2), 'to', Math.max(...done.map(one => one.contrast)).toFixed(2))
})

for (const colorScheme of ['light', 'dark']) view('text has enough contrast, ' + colorScheme, { colorScheme }, async page => {
  const data = demo(NOW)
  data.problem = 'Something went wrong'
  data.sessions[2].agents.push(...Array.from({ length: 9 }, (_, i) => agent('more' + i, { at: NOW - i * 2 * MIN, trouble: i ? '' : 'The last 3 steps failed' })))
  data.sessions[4].trouble = 'The last 3 steps failed'
  data.sessions[5].agents = []
  data.sessions[5].lastAt = NOW - 9 * MIN
  const tenth = [...data.sessions, session('ninth'), session('tenth', { group: 'finished' })]
  for (const [one, opens] of [[data, 'Add CSV export'], [data, 'Fix login redirect'], [data, 'Update the docs'], [{ ...data, sessions: tenth }, ''], [{ now: NOW }, '']]) {
    await page.evaluate(one => render(one), one)
    if (opens) await row(page, opens).locator('.toggle').click()
    const low = await page.evaluate(() => {
      const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
      // Lays the colors on top of each other, and adds the hover color to what can be clicked.
      const paint = colors => {
        for (const color of colors) { canvas.fillStyle = color; canvas.fillRect(0, 0, 1, 1) }
        return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3)
      }
      const light = rgb => rgb.map(v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0)
      const ink = getComputedStyle(document.body).color.replace('rgb(', 'rgba(').replace(')', ', .05)')
      const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, node => node.textContent.trim() && node.parentElement.checkVisibility() && node.parentElement.tagName !== 'SCRIPT' ? 1 : 2)
      const found = []
      let count = 0
      while (texts.nextNode()) {
        const one = texts.currentNode.parentElement, grounds = one.closest('.head') ? [ink] : []
        for (let up = one; up; up = up.parentElement) {
          grounds.unshift(getComputedStyle(up).backgroundColor)
          if (getComputedStyle(up).opacity !== '1') found.push(`${one.textContent}: see-through`)
        }
        const [a, b] = [light(paint(grounds)), light(paint([...grounds, getComputedStyle(one).color]))]
        const contrast = (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
        count++
        if (contrast < 4.5) found.push(`${one.textContent}: ${contrast.toFixed(2)}`)
      }
      return count > 10 ? found : ['found no text']
    })
    assert.deepEqual(low, [], opens)
  }
  assert.ok(await page.locator('#empty').isVisible())
})

view('the lights hold still when motion is unwanted', { reducedMotion: 'reduce' }, async page => {
  await show(page, many)
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0)
})

view('larger text sizes break nothing', async page => {
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync('* { font-size: 22px !important }')
    document.adoptedStyleSheets = [sheet]
  })
  await show(page, [...demo(NOW).sessions, ...many], { lookedAt: 1 })
  await page.locator('#fold').click()
  await row(page, 'Migrate to the new router').locator('.toggle').click()
  await fits(page)
  // No text may cover the text next to it.
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#top, .l1, .l2, .agents li, .foot, footer')].flatMap(line => {
    const boxes = [...line.children].filter(one => one.checkVisibility() && one.offsetWidth).map(one => one.getBoundingClientRect())
    return boxes.flatMap((a, i) => boxes.slice(i + 1).filter(b => a.right > b.left + 1 && b.right > a.left + 1 && a.bottom > b.top + 1 && b.bottom > a.top + 1)).map(() => line.textContent)
  })), [])
})

view('in the strip, waiting for you is told from working without its color', async page => {
  await show(page, [session('a', { history: [{ group: 'working', at: NOW - 40 * MIN }, { group: 'needs', at: NOW - 20 * MIN }] })])
  const drawn = name => page.locator('.strip .' + name).first().evaluate(one => getComputedStyle(one).backgroundImage)
  assert.equal(await drawn('working'), 'none')
  assert.match(await drawn('needs'), /^repeating-linear-gradient\(.*rgba\(0, 0, 0, 0\)/, 'dashes, with gaps between them')
})
