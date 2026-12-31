#!/bin/bash
# Downloads the source, builds "Claude Sessions.app" on this Mac, and opens it.
# Needs nothing beyond what ships with macOS. Run it again to update.
set -euo pipefail
[ "$(uname)" = Darwin ] || { echo "Claude Sessions only runs on macOS." >&2; exit 1; }

SOURCE=${CLAUDE_SESSIONS_SOURCE:-https://github.com/DeepReturn/claude-sessions/archive/refs/heads/main.tar.gz}
APP="$HOME/Applications/Claude Sessions.app"
WORK=$(mktemp -d); trap 'rm -r "$WORK"' EXIT

curl -fsSL "$SOURCE" -o "$WORK/source.tar.gz"
mkdir "$WORK/source"
tar -xzf "$WORK/source.tar.gz" -C "$WORK/source" --strip-components 1
bash "$WORK/source/session-menu-bar/build.sh"

# Close an older copy that is still running, so the new one opens.
pkill -f "$APP/Contents/MacOS/applet" 2>/dev/null && sleep 1 || true
open "$APP"
echo "Done. Look for the Claude Sessions icon in the menu bar."
