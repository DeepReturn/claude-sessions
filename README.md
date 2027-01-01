# Claude Sessions

[![Checks](https://github.com/DeepReturn/claude-sessions/actions/workflows/checks.yml/badge.svg)](https://github.com/DeepReturn/claude-sessions/actions/workflows/checks.yml)

See which Claude Code sessions need you, which are working, and which finished in the last 10 minutes.

| Menu bar app | Panel in the Claude desktop app |
| --- | --- |
| ![Menu listing sessions under Needs you, Working and Finished](docs/menu.png) | ![Panel listing the same sessions, each with an Open button](docs/panel.png) |

The sessions are made up. The menu was drawn by the app itself. The panel picture is an illustration, so its colors and spacing differ a little from the real one.

There are two parts. They don't depend on each other, so install one or both.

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

The number next to the icon is how many sessions need you or, if none do, how many are running. Click a session to open it in Claude. A session you started in a terminal or an editor has no link, so a click brings that app to the front instead. Inside tmux or over SSH the app can't be found, and the session is gray.

**Notify me when a session needs me**, in the same menu, is off at first. Switch it on and macOS asks whether Claude Sessions may send notifications. You then get one each time a session starts waiting for you.

**Still running in the background** lists sessions whose turn has ended while a command or an agent they started is still going. A forgotten preview server shows up here too, until it is stopped.

A session you have opened but not answered stays under **Needs you** for 24 hours after its last activity.

To start it at login, add it in System Settings > General > Login Items.

**Uninstall:** choose Quit Claude Sessions in its menu, then delete `~/Applications/Claude Sessions.app`. Remove it from Login Items if you added it.

## Panel

In a terminal:

```bash
claude plugin install session-board --marketplace DeepReturn/claude-sessions
```

Or in the desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace**, enter `DeepReturn/claude-sessions`, and add `session-board`.

The panel opens in new desktop sessions. Enter `/sessions` to open it again.

**Uninstall:**

```bash
claude plugin uninstall session-board
claude plugin marketplace remove claude-sessions
```

## What it reads

The menu bar app sends nothing and doesn't change your Claude files. The only thing it stores is whether notifications are on. It reads two folders:

- `~/.claude/sessions`
- `~/Library/Application Support/Claude/claude-code-sessions`

To find background work and the app a session runs in, it also looks at the list of running processes (`ps`) and at when agent files in `~/.claude/projects` last changed. It doesn't open those files.

The panel asks the desktop app for its session list. It opens a session with the macOS `open` command.

## Limits

- Both parts rely on internal Claude files and links. A Claude update can break them.
- The "waiting for permission" state hasn't been seen live yet, so it may not show up correctly.
- The menu bar app doesn't show cloud sessions, or programs that have detached from the session that started them.
- The app isn't notarized. Build it yourself instead of using a copy someone sends you.

## Development

```bash
# Menu bar app: the logic, with Node 22 or later on any system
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
