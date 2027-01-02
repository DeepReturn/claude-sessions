# Claude Sessions

[![Checks](https://github.com/DeepReturn/claude-sessions/actions/workflows/checks.yml/badge.svg)](https://github.com/DeepReturn/claude-sessions/actions/workflows/checks.yml)

See what Claude is doing at a glance: how many agents are working, on what, and which sessions need you.

<img src="docs/demo.gif" alt="A session stops to ask something and moves to the top of the overview. Clicking a session shows what was asked and what each agent is doing" width="420">

It follows your Mac's light or dark mode:

![The overview in light and dark: 20 agents working in 8 sessions, 2 need you](docs/overview.png)

The sessions in the pictures are made up.

There are two parts. Each works alone, but the menu bar app shows your session and weekly limit only with the panel installed.

| Part | Where it shows | Folder |
| --- | --- | --- |
| Menu bar app | macOS menu bar | `session-menu-bar` |
| Panel | Inside the Claude desktop app | `session-board` |

Unofficial. Not made or supported by Anthropic.

## Requirements

- For the menu bar app: macOS 14 or later. Used daily only on 26.0.1 with Apple silicon.
- For the panel: the Claude desktop app on macOS, with Claude Code 2.1.299 or later. Enter `/status` in a session to see yours. Installing it from GitHub also needs git.

## Menu bar app

Paste this into Terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/DeepReturn/claude-sessions/main/install.sh | bash
```

It downloads the source, builds `Claude Sessions.app` on your Mac, puts it in `~/Applications` and opens it. You don't need Xcode or git. Run it again to update.

You can read [install.sh](install.sh) first. To build from a copy you already have, run `bash session-menu-bar/build.sh`.

Click the icon to open the overview. At the top is the number of agents working right now: every session in the middle of a turn, plus every agent still at work.

Each session is one row, with a dot for each of its agents. The bar below it is its last hour: working, waiting for you, or idle. Click a row to see what you asked, what Claude said last and what each agent is doing.

Sessions that need you come first, and among them those that hold up the most agents. Two warnings show that something may be stuck:

- **quiet 9 min**: a working session or agent has written nothing for more than 5 minutes. A long command can be the reason.
- **The last 3 steps failed**: its newest steps all ended in an error.

The number next to the icon is how many sessions need you or, if none do, how many are running. **Open** and **Answer** open the session in Claude. A session you started in a terminal or an editor has no link, so they bring that app to the front instead. Inside tmux or over SSH the app can't be found, and the buttons are missing.

**Notify me when a session needs me**, at the bottom, is off at first. Switch it on and macOS asks whether Claude Sessions may send notifications. You then get one each time a session starts waiting for you.

A session whose turn has ended while a command or an agent it started is still going stays in the list as running in the background. A forgotten preview server shows up this way too, until it is stopped.

A session that has finished stays in the list for an hour. Those that finished since you last closed the overview are marked, and counted at the top.

With 10 or more sessions, the quiet ones go behind a button such as **7 quiet sessions**: those running in the background, and those that finished before you last looked. Sessions that finished since you last looked stay visible.

A session you have opened but not answered stays among those that need you for 24 hours after its last activity.

At the bottom is how much of your session limit and weekly limit is used, and when each resets. This needs the [panel](#panel): Claude Code tells it the numbers after each answer, and it passes them on. So they are as of the last answer in a session that started after you installed the panel, and don't include what you have used elsewhere since. Without a Claude subscription there are none.

To start it at login, add it in System Settings > General > Login Items.

**Uninstall:** click Quit in the overview, then delete `~/Applications/Claude Sessions.app`. Remove it from Login Items if you added it.

## Panel

In a terminal:

```bash
claude plugin install session-board --marketplace DeepReturn/claude-sessions
```

Or in the desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace**, enter `DeepReturn/claude-sessions`, and add `session-board`.

The panel opens in new desktop sessions. Enter `/sessions` to open it again. In a terminal, `/sessions` answers with the same overview as text.

**Uninstall:**

```bash
claude plugin uninstall session-board
claude plugin marketplace remove claude-sessions
```

Then delete `~/Library/Application Support/Claude Sessions`, where it keeps your limits.

## What it reads

Both parts send nothing and don't change your Claude files. The menu bar app stores only whether notifications are on. The panel stores only how much of your limits is used, in `~/Library/Application Support/Claude Sessions/limits.json`. They read:

- `~/.claude/sessions` and `~/Library/Application Support/Claude/claude-code-sessions`: your sessions, their titles and whether they wait for you
- `~/.claude/projects`: the end of the transcripts of sessions that are open, to show what you asked, what Claude said last, and what each session and agent is doing
- `~/.claude/plugins/installed_plugins.json`: whether the panel is installed, as the menu bar app needs it to show your limits
- the list of running processes (`ps`), to find background work and the app a session runs in

The panel also asks the desktop app for its session list. Clicks use the macOS `open` command.

In a terminal, the answer to `/sessions` is for you alone: Claude in that conversation doesn't get to read it. Older versions of Claude Code don't know that distinction, so there Claude can read it.

## Limits

- Both parts rely on internal Claude files and links. A Claude update can break them.
- The "waiting for permission" state hasn't been seen live yet, so it may not show up correctly.
- The menu bar app doesn't show cloud sessions, or programs that have detached from the session that started them.
- The app isn't notarized. Build it yourself instead of using a copy someone sends you.

## Development

```bash
# The logic and the overview page, with Node 22 or later on any system.
# The page is tested only if Playwright is installed.
node --test session-menu-bar/test/*.test.js
# Menu bar app: build and start the real one with made-up sessions, on a Mac
bash session-menu-bar/test/app.sh
# Panel
claude plugin validate session-board
claude plugin test session-board
```

GitHub runs all of these on every pull request, and weekly to notice when a Claude Code update breaks the panel.

Running the panel from this folder creates `session-board/.claude-plugin/types/`. Those files can list your private connectors. Git ignores them, and they should never be committed.

## License

[MIT](LICENSE)
