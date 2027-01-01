export type Group = 'needs' | 'working' | 'background' | 'finished'

export type Agent = {
  title: string
  type: string
  doing: string
  startedAt: number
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
  contextTokens: number
  isFailed: boolean
  /** Last activity; for 'needs', since when it waits. */
  at: number
  /** Start of the running turn. */
  startedAt: number
  question: string
  doing: string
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
