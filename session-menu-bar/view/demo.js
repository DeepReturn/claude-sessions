// Made-up sessions, for working on the overview without a Mac and for the pictures in the README:
// 8 sessions and 20 agents, one of them quiet, one in trouble, and one session that finished since the last look.
const MIN = 60_000
function demo(now) {
  const ago = minutes => now - minutes * MIN
  const agent = (id, title, type, doing, minutes, more) =>
    ({ id, title, type, doing, startedAt: ago(minutes), at: now, isWorking: true, ...more })
  const done = (id, title, type, said) => ({ id, title, type, doing: '', said, startedAt: ago(20), at: ago(3), isWorking: false })
  const history = (...steps) => steps.map(([group, minutes]) => ({ group, at: ago(minutes) }))
  const session = fields => ({ where: 'Claude app', branch: '', question: '', doing: '', model: 'Opus 5.6', contextTokens: 0, commands: [], agents: [], lastAt: fields.at, ...fields })
  return {
    now, notifies: true, problem: '', lookedAt: ago(10),
    limits: { five_hour: { percent: 42, resetsAt: now + 130 * MIN, at: now }, seven_day: { percent: 63, resetsAt: now + 3 * 24 * 60 * MIN, at: now } },
    sessions: [
      session({ key: 'local_1', opens: 'local_1', group: 'needs', title: 'Fix login redirect', project: 'web-shop', branch: 'fix/login', at: ago(2), startedAt: ago(26), contextTokens: 88_000,
        question: 'Should old links keep working after the change?', asked: 'After login, send people back to the page they came from', said: 'Two ways to do it. Should old links keep working after the change?',
        history: history(['working', 40], ['finished', 15], ['working', 12], ['needs', 2]),
        agents: [
          agent('b1', 'Trace the redirect', 'Explore', 'Reading auth.ts', 5),
          agent('b2', 'Try it in the browser', 'builder', 'Running the preview', 3),
          done('b3', 'List the old links', 'Explore', 'Found 14'),
        ] }),
      session({ key: 'local_2', opens: 'local_2', group: 'needs', title: 'Choose a chart library', project: 'sales-dashboard', at: ago(14), startedAt: ago(40), contextTokens: 41_000,
        question: 'Pick one: Recharts, visx or Chart.js', asked: 'Which chart library fits the dashboard?', history: history(['working', 40], ['needs', 14]) }),
      session({ key: 'local_3', opens: 'local_3', group: 'working', title: 'Add CSV export', project: 'invoice-tool', branch: 'csv-export', at: now, startedAt: ago(4), doing: 'Waiting for its agents', contextTokens: 154_000,
        asked: 'Add a CSV export to the invoice list',
        history: history(['working', 34], ['needs', 9], ['working', 4]),
        agents: [
          agent('a1', 'Build the export button', 'builder', 'Editing ExportButton.tsx', 4),
          agent('a2', 'Write tests for odd characters', 'builder', 'Running the tests', 3),
          agent('a3', 'Review the file format', 'reviewer', 'Reading csv.ts', 1),
          done('a4', 'Find where invoices are loaded', 'Explore', 'In invoices/list.ts'),
        ] }),
      session({ key: 'local_4', opens: 'local_4', group: 'working', title: 'Migrate to the new router', project: 'web-shop', branch: 'router-v7', at: now, startedAt: ago(52), doing: 'Running the type check', contextTokens: 131_000,
        asked: 'Move every page to the new router', history: history(['working', 58], ['finished', 44], ['working', 40], ['needs', 20], ['working', 15]),
        agents: [
          agent('c1', 'Move the shop pages', 'builder', 'Editing cart.tsx', 14),
          agent('c2', 'Move the account pages', 'builder', 'Editing profile.tsx', 14),
          agent('c3', 'Move the admin pages', 'builder', 'Running the tests', 13, { trouble: 'The last 3 steps failed' }),
          agent('c4', 'Update the links', 'builder', 'Editing Nav.tsx', 9),
          agent('c5', 'Check the redirects', 'reviewer', 'Reading routes.ts', 6),
          agent('c6', 'Fix the type errors', 'builder', 'Editing types.d.ts', 2),
          done('c7', 'List every route', 'Explore', '41 routes'),
          done('c8', 'Read the upgrade guide', 'Explore', '3 breaking changes'),
        ] }),
      session({ key: '812.json', opens: '/Applications/Terminal.app', where: 'Terminal', group: 'working', title: 'Write tests for the parser', project: 'recipe-app', branch: 'main', at: now, startedAt: ago(7), doing: 'Editing parser.test.js', model: 'Sonnet 5.6', contextTokens: 62_000,
        agents: [
          agent('d1', 'Cover the units', 'builder', 'Editing units.test.js', 5),
          agent('d2', 'Cover the fractions', 'builder', 'Running the tests', 4),
        ] }),
      session({ key: 'local_6', opens: 'local_6', group: 'working', title: 'Speed up image loading', project: 'portfolio', branch: 'lazy-images', at: now, startedAt: ago(21), doing: 'Reading the build output', contextTokens: 97_000,
        history: history(['working', 21], ['finished', 12], ['working', 10]),
        agents: [
          agent('e1', 'Measure the page', 'builder', 'Running Lighthouse', 9, { at: ago(9) }),
          agent('e2', 'Resize the photos', 'builder', 'Editing images.config.js', 6),
        ] }),
      session({ key: 'local_7', opens: 'local_7', group: 'background', title: 'Try the new start page', project: 'portfolio', at: ago(48), startedAt: ago(90), commands: [{ startedAt: ago(48) }], contextTokens: 97_000,
        history: history(['working', 55], ['background', 48]),
        agents: [agent('f1', 'Watch the preview', 'builder', 'Waiting for a change', 48)] }),
      session({ key: 'local_8', opens: 'local_8', group: 'finished', title: 'Update the docs', project: 'weather-app', at: ago(6), startedAt: ago(31), contextTokens: 73_000,
        asked: 'Bring the README up to date', said: 'The README now covers the install steps and both new flags.', history: history(['working', 31], ['finished', 6]) }),
    ],
  }
}
if (typeof module !== 'undefined') module.exports = { demo }
