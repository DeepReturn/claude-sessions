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
    const context = await browser.newContext({ viewport: { width: 420, height: 640 }, ...(run === options ? {} : options) })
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
const fits = async page => {
  assert.deepEqual(await page.evaluate(() => [document.documentElement, document.getElementById('list')]
    .map(one => one.scrollWidth - one.clientWidth)), [0, 0], 'nothing is wider than the popover')
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.card *, header *, footer *')].filter(one => {
    const box = one.getBoundingClientRect()
    return box.width && (box.right > innerWidth || box.left < 0)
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
  assert.equal(await page.locator('section:visible').count(), 0)
  await fits(page)
  await show(page, [session('a')])
  assert.ok(!await page.isVisible('#empty'))
  await page.evaluate(() => render({}))
  assert.ok(await page.isVisible('#empty'))
})

view('shows the sessions in their groups and posts what is clicked', async page => {
  await page.evaluate(data => render(data), demo(NOW))
  assert.equal(await page.textContent('#headline'), '5 agents working')
  assert.equal(await page.textContent('#summary'), 'in 2 sessions · 2 need you')
  assert.deepEqual(await page.locator('section:visible > h2').allTextContents(), ['Needs you', 'Working', 'Still running in the background', 'Finished in the last 10 min'])
  assert.deepEqual(await page.locator('.card .title').allTextContents(),
    ['Fix login redirect', 'Choose a chart library', 'Write tests for the parser', 'Add CSV export', 'Try the new start page', 'Update the docs'])
  assert.equal(await page.getByRole('img', { name: '2 need you, 5 working, 1 in the background, 1 finished' }).locator('.light').count(), 9)
  // All of the row can be clicked, not just the title.
  await page.locator('.question >> nth=0').click({ force: true })
  await page.getByRole('button', { name: 'Write tests for the parser' }).click()
  await page.getByRole('checkbox').click()
  await page.getByRole('button', { name: 'Quit' }).click()
  assert.deepEqual(await page.evaluate(() => posted),
    [{ name: 'open', value: 'local_1' }, { name: 'open', value: '/Applications/Terminal.app' }, { name: 'notify', value: false }, { name: 'quit', value: undefined }])
})

view('one session, in the right words', async page => {
  const words = () => page.locator('header').evaluate(one => [one.querySelector('h1').textContent, one.querySelector('p').textContent])
  await show(page, [session('a')])
  assert.deepEqual(await words(), ['1 agent working', 'in 1 session'])
  await show(page, [session('a', { group: 'needs' })])
  assert.deepEqual(await words(), ['1 session needs you', 'No agents are working.'])
  await show(page, [session('a', { group: 'background' })])
  assert.deepEqual(await words(), ['All quiet', '1 session left something running in the background.'])
  await show(page, [session('a', { group: 'finished' })])
  assert.deepEqual(await words(), ['All quiet', 'Nothing is running, and nothing needs you.'])
})

view('says how long in plain words', async page => {
  const time = async (group, ago) => {
    await show(page, [session('a', { group, at: ago && NOW - ago, startedAt: ago && NOW - ago })])
    return page.locator('.card .time').textContent()
  }
  for (const [ago, working, finished] of [
    [1, 'just started', 'just now'], [-MIN, 'just started', 'just now'], [34 * MIN, '34 min', '34 min ago'], [60 * MIN, '1 h', '1 h ago'],
    [95 * MIN, '1 h 35 min', '1 h ago'], [24 * 60 * MIN, '1 day', '1 day ago'], [50 * 60 * MIN, '2 days', '2 days ago'], [0, '', ''],
  ]) assert.deepEqual([await time('working', ago), await time('finished', ago)], [working, finished])
})

view('30 sessions with 48 agents fit and scroll', async page => {
  await show(page, many)
  assert.equal(await page.locator('.card').count(), 30)
  assert.equal(await page.textContent('#headline'), '48 agents working')
  await fits(page)
  assert.ok(await page.evaluate(() => document.getElementById('list').clientHeight > 300), 'the list keeps most of the room')
  assert.ok(await page.locator('footer').evaluate(one => one.getBoundingClientRect().bottom <= 640))
})

view('12 agents in a session: those at work come first, the rest opens and stays open', async page => {
  const agents = Array.from({ length: 12 }, (_, i) => agent('a' + i, { isWorking: i > 8, startedAt: NOW - i * MIN, at: NOW - i * MIN }))
  const titles = () => page.locator('.agents li > .cut').allTextContents()
  await show(page, [session('a', { agents })])
  assert.deepEqual(await titles(), ['Agent a11', 'Agent a10', 'Agent a9', 'Agent a0', 'Agent a1', 'Agent a2', 'Agent a3'])
  const more = page.locator('.more')
  assert.equal(await more.textContent(), 'Show 5 more')
  assert.equal(await more.getAttribute('aria-expanded'), 'false')
  await more.click()
  assert.equal((await titles()).length, 12)
  await show(page, [session('b'), session('a', { agents })])
  assert.equal((await titles()).length, 12)
  const opened = page.locator('.more:visible')
  assert.equal(await opened.getAttribute('aria-expanded'), 'true')
  assert.ok(await opened.evaluate(one => one === document.activeElement))
  await opened.click()
  assert.equal((await titles()).length, 7)
  // A button that would show just one more isn't worth its line.
  await show(page, [session('a', { agents: agents.slice(0, 8) })])
  assert.equal((await titles()).length, 8)
  assert.equal(await page.locator('.more:visible').count(), 0)
})

view('agents that are done only show while their session works', async page => {
  const agents = [agent('a'), agent('b', { isWorking: false })]
  for (const [group, count] of [['working', 2], ['needs', 1], ['background', 1], ['finished', 1]]) {
    await show(page, [session('a', { group, agents })])
    assert.equal(await page.locator('.agents li').count(), count, group)
  }
})

view('very long texts stay inside', async page => {
  const long = 'unbroken_'.repeat(70), words = 'Should old links keep working? '.repeat(20)
  await show(page, [
    session('a', { group: 'needs', title: long, question: words, project: long, branch: long }),
    session('b', { group: 'needs', title: words, question: long, branch: long, where: 'Terminal' }),
    session('c', { title: long, doing: long, project: long, model: long, agents: [agent('a', { title: long, type: long, doing: long })] }),
    session('d', { group: 'finished', title: long, branch: long }),
  ], { problem: long })
  await fits(page)
  for (const question of await page.locator('.question:visible').all()) {
    const lines = await question.evaluate(one => one.clientHeight / parseFloat(getComputedStyle(one).lineHeight))
    assert.ok(lines > 3.5 && lines < 4.5, lines + ' lines')
  }
  // A long branch takes no room from the short facts next to it.
  assert.deepEqual(await page.locator('.card').nth(1).locator('.meta > *').evaluateAll(all => all.map(one => one.scrollWidth > one.clientWidth)), [false, true, false, false])
})

view('missing fields leave no trace', async page => {
  await page.evaluate(() => render({ sessions: [
    null, {}, { group: 'needs' }, { group: 'working', agents: [{}, null, { isWorking: true }] }, { group: 'working', key: null, title: null, agents: null },
    { group: 'finished', key: 'same', title: 7 }, { group: 'finished', key: 'same' },
  ] }))
  assert.deepEqual(await page.locator('.card .title').allTextContents(), ['Untitled session', 'Untitled session', 'Untitled session', '7', 'Untitled session'])
  const body = await page.locator('body').innerText()
  assert.doesNotMatch(body, /undefined|null|NaN|\[object|·\s*(\n|$)/)
  assert.equal(await page.locator('.row button').count(), 0, 'nothing to open, so nothing to click')
  await fits(page)
})

view('HTML in any text is shown as text', async page => {
  const html = '<img src=x onerror="window.isHacked=true"><b>bold</b>'
  await show(page, [
    session('a', { group: 'needs', title: html, question: html, project: html, branch: html, where: html, model: html }),
    session('b', { title: html, doing: html, agents: [agent('a', { title: html, type: html, doing: html })] }),
  ], { problem: html })
  assert.equal(await page.locator('#list img, .card b').count(), 0)
  for (const place of ['#problem', '.question >> nth=0', '.needs .title', '.needs .meta > * >> nth=0', '.doing >> nth=1', '.agents .cut >> nth=0', '.agents .meta > * >> nth=1']) {
    assert.equal(await page.locator(place).textContent(), html, place)
  }
  assert.equal(await page.evaluate(() => window.isHacked), undefined)
})

view('rendering again keeps elements, focus, hover, scroll position and the lights', async page => {
  await show(page, many)
  const target = page.locator('.card', { hasText: 'Title s13' })
  await target.scrollIntoViewIfNeeded()
  await target.locator('.row').hover()
  await target.locator('.row button').focus()
  await page.waitForTimeout(300)
  const before = await page.evaluate(() => {
    window.elements = [...document.querySelectorAll('.card, .agents li, .light')]
    window.breathing = document.getAnimations().map(one => [one, one.currentTime])
    return { top: document.getElementById('list').scrollTop, y: document.activeElement.getBoundingClientRect().top, animations: breathing.length }
  })
  assert.ok(before.top > 0)
  assert.ok(before.animations > 40)
  // What collect.js does all the time: the most active session comes first.
  await show(page, [...many].reverse().map(one => ({ ...one, doing: 'Something else' })), { now: NOW + 5000 })
  const same = await page.evaluate(() => ({
    isSame: elements.every(one => one.isConnected) && elements.length === document.querySelectorAll('.card, .agents li, .light').length,
    top: document.getElementById('list').scrollTop,
    focused: document.activeElement.textContent,
    hovered: document.querySelector('.card:hover').one.key,
    isBreathing: breathing.every(([one, at]) => one.playState === 'running' && one.currentTime >= at),
  }))
  assert.deepEqual(same, { isSame: true, top: before.top, focused: 'Title s13', hovered: 's13', isBreathing: true })
  // New sessions above push nothing away.
  await show(page, [session('new1', { group: 'needs' }), session('new2', { group: 'needs' }), ...many])
  const y = await page.evaluate(() => document.activeElement.getBoundingClientRect().top)
  assert.ok(Math.abs(y - before.y) < 1, `moved by ${y - before.y}`)
})

view('a session keeps the focus when it moves to another group', async page => {
  await show(page, [session('a'), session('b')])
  await page.locator('.card', { hasText: 'Title a' }).locator('button').first().focus()
  await show(page, [session('a', { group: 'needs', question: 'Well?' }), session('b')])
  assert.equal(await page.evaluate(() => document.activeElement.ariaLabel), 'Answer: Title a')
  assert.equal(await page.locator('.needs .card').count(), 1)
  // At the top, a session that needs you comes into view.
  assert.equal(await page.evaluate(() => document.getElementById('list').scrollTop), 0)
})

view('a light that moves, or a new one, breathes along with the others', async page => {
  const agents = [agent('x'), agent('y')]
  await show(page, [session('a', { agents }), session('b')])
  await page.waitForTimeout(100)
  await show(page, [session('a', { group: 'needs', agents }), session('b'), session('c')])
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

view('has headings, named buttons and a name for each light', async page => {
  await page.evaluate(data => render(data), demo(NOW))
  assert.match(await page.locator('body').ariaSnapshot(), /heading "5 agents working" \[level=1\][^]*heading "Needs you" \[level=2\][^]*button "Answer: Fix login redirect"[^]*heading "Add CSV export" \[level=3\][^]*list "Agents"[^]*img "Working"[^]*img "Finished"/)
  const button = page.getByRole('button', { name: 'Answer: Fix login redirect' })
  assert.match(await button.evaluate(one => document.getElementById(one.getAttribute('aria-describedby')).textContent), /^Should old links/)
  await page.keyboard.press('Tab')
  assert.ok(await button.evaluate(one => one === document.activeElement && getComputedStyle(one, '::after').outlineStyle === 'solid'))
  await page.keyboard.press('Enter')
  assert.equal(await page.evaluate(() => posted[0].value), 'local_1')
})

for (const colorScheme of ['light', 'dark']) view('text has enough contrast, ' + colorScheme, { colorScheme }, async page => {
  const data = demo(NOW)
  data.problem = 'Something went wrong'
  data.sessions[2].agents.push(...Array.from({ length: 9 }, (_, i) => agent('more' + i)))
  for (const one of [data, { now: NOW }]) {
    await page.evaluate(one => render(one), one)
    const low = await page.evaluate(() => {
      const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
      // Lays the colors on top of each other, and adds the hover color to rows.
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
        const one = texts.currentNode.parentElement, grounds = one.closest('.row') ? [ink] : []
        for (let up = one; up; up = up.parentElement) grounds.unshift(getComputedStyle(up).backgroundColor)
        const [a, b] = [light(paint(grounds)), light(paint([...grounds, getComputedStyle(one).color]))]
        const contrast = (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
        count++
        if (contrast < 4.5) found.push(`${one.textContent}: ${contrast.toFixed(2)}`)
      }
      return count > 10 ? found : ['found no text']
    })
    assert.deepEqual(low, [])
  }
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
  await show(page, [...demo(NOW).sessions, ...many])
  await fits(page)
  // No text may cover the text next to it.
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.line, .agents li, footer')].flatMap(line => {
    const boxes = [...line.children].filter(one => one.checkVisibility() && one.offsetWidth).map(one => one.getBoundingClientRect())
    return boxes.flatMap((a, i) => boxes.slice(i + 1).filter(b => a.right > b.left + 1 && b.right > a.left + 1 && a.bottom > b.top + 1 && b.bottom > a.top + 1)).map(() => line.textContent)
  })), [])
})
