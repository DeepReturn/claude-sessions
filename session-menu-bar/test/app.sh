#!/bin/bash
# Builds the real app on a Mac, starts it with made-up sessions in a temporary home
# folder, and checks the menu. Your own sessions and apps are not read or touched.
set -euo pipefail
cd "$(dirname "$0")/.."
TEMP=$(mktemp -d)
PIDS=()
cleanup() {
  for pid in ${PIDS[@]+"${PIDS[@]}"}; do
    pkill -P "$pid" || true
    kill "$pid" 2>/dev/null || true
  done
  rm -r "$TEMP"
}
trap cleanup EXIT

export HOME="$TEMP" CFFIXED_USER_HOME="$TEMP"
bash build.sh
codesign --verify --strict "$HOME/Applications/Claude Sessions.app"

LIVE="$HOME/.claude/sessions"
SAVED="$HOME/Library/Application Support/Claude/claude-code-sessions/a/b"
mkdir -p "$LIVE" "$SAVED"
NOW=$(($(date +%s) * 1000))

# add_live <status> <last change> <name> <command>: a session backed by a real process.
add_live() {
  bash -c "$4" &
  PIDS+=($!)
  echo "{\"pid\": $!, \"sessionId\": \"cli-$!\", \"cwd\": \"/x/web-shop\", \"name\": \"$3\", \"status\": \"$1\", \"statusUpdatedAt\": $2}" > "$LIVE/$!.json"
}
add_live busy "$NOW" "Add CSV export" "sleep 120; :"
add_live idle "$NOW" "Update the docs" "sleep 120; :"
# The word in the command is how the app knows a command that Claude started.
add_live idle $((NOW - 3600000)) "Preview server" "bash -c ': shell-snapshots/made-up; sleep 120; :'; :"
echo "{\"sessionId\": \"local_1\", \"title\": \"Choose a chart library\", \"cwd\": \"/x/dashboard\", \"lastActivityAt\": $NOW, \"standingAsk\": {}}" > "$SAVED/local_1.json"

export CLAUDE_SESSIONS_DUMP="$TEMP/menu.txt"
"$HOME/Applications/Claude Sessions.app/Contents/MacOS/applet" > "$TEMP/app.log" 2>&1 &
PIDS+=($!)
for _ in $(seq 60); do
  [ ! -s "$CLAUDE_SESSIONS_DUMP" ] || break
  sleep 1
done
[ -s "$CLAUDE_SESSIONS_DUMP" ] || { echo "The app drew no menu within 60 s:" >&2; cat "$TEMP/app.log" >&2; exit 1; }
cat "$CLAUDE_SESSIONS_DUMP"

# Running times can differ by a minute on a slow Mac, so they are left out.
sed -E -e '1s/ visible:.*//' -e 's/, (now|[0-9]+ min)\)$/)/' "$CLAUDE_SESSIONS_DUMP" > "$TEMP/got.txt"
cat > "$TEMP/expected.txt" <<'MENU'
icon: true title: 1
Needs you
Choose a chart library  (dashboard)
Working
Add CSV export  (web-shop)
Still running in the background
Preview server  (web-shop)
Finished in the last 10 min
Update the docs  (web-shop)

Notify me when a session needs me
Quit Claude Sessions
MENU
diff "$TEMP/expected.txt" "$TEMP/got.txt"
echo "The menu is right."
