// Made-up sessions, for working on the overview without a Mac and for the pictures in the README.
const MIN = 60_000
function demo(now) {
  const agent = (id, title, type, doing, minutes, isWorking = true) =>
    ({ id, title, type, doing, startedAt: now - minutes * MIN, at: now - (isWorking ? 0 : 2 * MIN), isWorking })
  const session = fields => ({ where: 'Claude app', branch: '', question: '', doing: '', model: 'Opus 5.6', contextTokens: 0, commands: [], agents: [], ...fields })
  return {
    now, notifies: true, problem: '',
    sessions: [
      session({ key: 'local_1', opens: 'local_1', group: 'needs', title: 'Fix login redirect', project: 'web-shop', branch: 'fix/login', at: now - 2 * MIN, startedAt: now - 26 * MIN, question: 'Should old links keep working after the change?', contextTokens: 88_000 }),
      session({ key: 'local_2', opens: 'local_2', group: 'needs', title: 'Choose a chart library', project: 'sales-dashboard', at: now - 14 * MIN, startedAt: now - 40 * MIN, contextTokens: 41_000 }),
      session({ key: 'local_3', opens: 'local_3', group: 'working', title: 'Add CSV export', project: 'invoice-tool', branch: 'csv-export', at: now, startedAt: now - 34 * MIN, doing: 'Waiting for its agents', contextTokens: 154_000,
        agents: [
          agent('a1', 'Build the export button', 'builder', 'Editing ExportButton.tsx', 6),
          agent('a2', 'Write tests for odd characters', 'builder', 'Running the tests', 4),
          agent('a3', 'Review the file format', 'reviewer', 'Reading csv.ts', 1),
          agent('a4', 'Find where invoices are loaded', 'Explore', '', 9, false),
        ] }),
      session({ key: '812.json', opens: '/Applications/Terminal.app', where: 'Terminal', group: 'working', title: 'Write tests for the parser', project: 'recipe-app', branch: 'main', at: now, startedAt: now - 7 * MIN, doing: 'Editing parser.test.js', model: 'Sonnet 5.6', contextTokens: 62_000 }),
      session({ key: 'local_5', opens: 'local_5', group: 'background', title: 'Try the new start page', project: 'portfolio', at: now - 48 * MIN, startedAt: now - 90 * MIN, commands: [{ startedAt: now - 48 * MIN }], contextTokens: 97_000 }),
      session({ key: 'local_6', opens: 'local_6', group: 'finished', title: 'Update the docs', project: 'weather-app', at: now - 6 * MIN, startedAt: now - 31 * MIN, contextTokens: 73_000 }),
    ],
  }
}
if (typeof module !== 'undefined') module.exports = { demo }
