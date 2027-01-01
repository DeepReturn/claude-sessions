// Draws docs/overview.png for the README from the made-up sessions, light next to dark.
// Run by hand after a change to the overview. Needs Playwright: node session-menu-bar/view/pictures.js
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('playwright')
const { demo } = require('./demo')

async function main() {
  const browser = await chromium.launch()
  const pictures = []
  for (const colorScheme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: 420, height: 640 }, deviceScaleFactor: 2, colorScheme })
    await page.goto(pathToFileURL(path.join(__dirname, 'overview.html')).href)
    await page.evaluate(data => render(data), demo(Date.now()))
    // As high as it takes to show every session.
    const more = await page.evaluate(() => { const list = document.getElementById('list'); return list.scrollHeight - list.clientHeight })
    await page.setViewportSize({ width: 420, height: 640 + more })
    pictures.push((await page.screenshot({ animations: 'disabled' })).toString('base64'))
  }
  const page = await browser.newPage({ viewport: { width: 920, height: 640 }, deviceScaleFactor: 2 })
  await page.setContent(`<style>
    body { margin: 0; padding: 24px; display: inline-flex; gap: 32px }
    img { width: 420px; border-radius: 14px; box-shadow: 0 0 0 1px #8886, 0 6px 18px #0004 }
  </style>` + pictures.map(data => `<img src="data:image/png;base64,${data}">`).join(''))
  await page.locator('body').screenshot({ path: path.join(__dirname, '../../docs/overview.png'), omitBackground: true })
  await browser.close()
}
main()
