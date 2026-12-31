# Claude Sessions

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

- macOS. Tested only on 26.0.1 with Apple silicon.
- The Claude desktop app
- For the panel: Claude Code 2.1.286 or later in the desktop app. Enter `/status` in a session to see yours. Installing it from GitHub also needs git.

## Menu bar app

Paste this into Terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/DeepReturn/claude-sessions/main/install.sh | bash
```

It downloads the source, builds `Claude Sessions.app` on your Mac, puts it in `~/Applications` and opens it. You don't need Xcode or git. Run it again to update.

You can read [install.sh](install.sh) first. To build from a copy you already have, run `bash session-menu-bar/build.sh`.

The number next to the icon is how many sessions need you or, if none do, how many are running. Click a session to open it in Claude.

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

The menu bar app sends nothing and doesn't change your Claude files. It reads two folders:

- `~/.claude/sessions`
- `~/Library/Application Support/Claude/claude-code-sessions`

To find background work, it also looks at the list of running processes (`ps`) and at when agent files in `~/.claude/projects` last changed. It doesn't open those files.

The panel asks the desktop app for its session list. It opens a session with the macOS `open` command.

## Limits

- Both parts rely on internal Claude files and links. A Claude update can break them.
- The "waiting for permission" state hasn't been seen live yet, so it may not show up correctly.
- The menu bar app doesn't show cloud sessions, or programs that have detached from the session that started them.
- The app isn't notarized. Build it yourself instead of using a copy someone sends you.

## Development

```bash
claude plugin validate session-board
claude plugin test session-board
```

Running the panel from this folder creates `session-board/.claude-plugin/types/`. Those files can list your private connectors. Git ignores them, and they should never be committed.

## License

[MIT](LICENSE)
