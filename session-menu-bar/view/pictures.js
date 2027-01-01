// Draws docs/overview.png for the README from the made-up sessions, light next to dark, each as large as the popover.
// Run by hand after a change to the overview. Needs Playwright: node session-menu-bar/view/pictures.js
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { chromium } = require('playwright')
const { demo } = require('./demo')

async function main() {
  const browser = await chromium.launch()
  const pictures = []
  for (const colorScheme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: 420, height: 690 }, deviceScaleFactor: 2, colorScheme })
    await page.goto(pathToFileURL(path.join(__dirname, 'overview.html')).href)
    await page.evaluate(data => render(data), demo(Date.now()))
    pictures.push((await page.screenshot({ animations: 'disabled' })).toString('base64'))
  }
  const page = await browser.newPage({ viewport: { width: 920, height: 738 }, deviceScaleFactor: 2 })
  // A gray that both the light and the dark page stand out from, on GitHub's white and on its black.
  await page.setContent(`<style>
    body { margin: 0; padding: 24px; display: inline-flex; gap: 32px; background: #8b8e94 }
    img { width: 420px; border-radius: 14px; box-shadow: 0 0 0 1px #0003, 0 6px 18px #0005 }
  </style>` + pictures.map(data => `<img src="data:image/png;base64,${data}">`).join(''))
  await page.locator('body').screenshot({ path: path.join(__dirname, '../../docs/overview.png') })
  await browser.close()
}
main()
