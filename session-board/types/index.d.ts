export type Group = 'needs' | 'working' | 'background' | 'finished'

export type Agent = {
  title: string
  type: string
  doing: string
  /** What goes wrong, such as 'The last 3 steps failed'. */
  trouble: string
  startedAt: number
  /** Its last entry. */
  at: number
  isWorking: boolean
}

/** Times are in ms since the epoch, 0 when unknown. Text that is unknown is empty. */
export type Row = {
  id: string
  group: Group
  title: string
  project: string
  branch: string
  /** The app it runs in; empty for the Claude app. */
  where: string
  model: string
  isFailed: boolean
  /** Last activity; for 'needs', since when it waits. */
  at: number
  /** Start of the running turn. */
  startedAt: number
  /** Its own last entry, not its agents'. Only from collect.js. */
  lastAt: number
  question: string
  /** What the person asked of it. Only from collect.js. */
  asked: string
  doing: string
  /** What goes wrong, such as 'The last 3 steps failed'. */
  trouble: string
  /** The last thing Claude said in it. */
  said: string
  agents: Agent[]
  /** As the app's list gave it, so check it before opening. */
  link: string
  /** Path of the app to bring to the front when there is no link. Only from collect.js. */
  app: string
}

export type Board = {
  rows: Row[]
  /** When the sessions were last read; 0 before the first read. */
  readAt: number
  /** True when only this Mac's own files could be read, not the app's list. */
  isPartial: boolean
  /** Why the last read failed; empty when it worked. */
  problem: string
}

declare module 'claude-code' {
  interface PluginState {
    'session-board': { board: Shaped<Board> }
  }
}
