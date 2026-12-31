export type Section = 'needs' | 'working' | 'finished'

export type Row = {
  id: string
  title: string
  project: string
  section: Section
  isFailed: boolean
  /** When the session was last active, in ms since the epoch. */
  at: number
  link: string
}

export type Board = {
  rows: Row[]
  /** When the list was last read; 0 before the first read. */
  readAt: number
  /** Why the last read failed; empty when it worked. */
  problem: string
}

declare module 'claude-code' {
  interface PluginState {
    'session-board': { board: Shaped<Board> }
  }
}
