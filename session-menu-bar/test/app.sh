#!/bin/bash
# Builds the real app on a Mac, starts it with made-up sessions in a temporary home
# folder, and checks the overview. Your own sessions and apps are not read or touched.
# With a path as its argument, it saves a picture of the overview there.
set -euo pipefail
PICTURE=${1:-}
case "$PICTURE" in ''|/*) ;; *) PICTURE="$PWD/$PICTURE" ;; esac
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

export CLAUDE_SESSIONS_DUMP="$TEMP/overview.txt"
"$HOME/Applications/Claude Sessions.app/Contents/MacOS/applet" > "$TEMP/app.log" 2>&1 &
PIDS+=($!)
for _ in $(seq 60); do
  [ ! -s "$CLAUDE_SESSIONS_DUMP" ] || break
  sleep 1
done
[ -s "$CLAUDE_SESSIONS_DUMP" ] || { echo "The app drew no overview within 60 s:" >&2; cat "$TEMP/app.log" >&2; exit 1; }
cat "$CLAUDE_SESSIONS_DUMP"
[ -z "$PICTURE" ] || cp "$CLAUDE_SESSIONS_DUMP.png" "$PICTURE"

# Only the lines that matter here, in their order, so the page can change around them.
cat > "$TEMP/expected.txt" <<'LINES'
icon: true title: 1
Needs you
Choose a chart library
Working
Add CSV export
Still running in the background
Preview server
Finished in the last 10 min
Update the docs
Notify me when a session needs me
LINES
sed -E '1s/ visible:.*//' "$CLAUDE_SESSIONS_DUMP" | grep -xF -f "$TEMP/expected.txt" > "$TEMP/got.txt" || true
diff "$TEMP/expected.txt" "$TEMP/got.txt"
echo "The overview is right."

# What a click in the page does, in the same script without the app around it. Finder stands
# in for a session in a terminal, because it always runs and has a Dock icon.
unset CLAUDE_SESSIONS_DUMP
FINDER=$(pgrep -x Finder | head -1)
echo "{\"pid\": $FINDER, \"sessionId\": \"cli-finder\", \"cwd\": \"/x/shop\", \"name\": \"In a terminal\", \"status\": \"busy\", \"statusUpdatedAt\": $NOW}" > "$LIVE/finder.json"
{
  cat ../session-board/collect.js
  sed 's/^function run()/function start()/' app.js
  cat <<'JS'
function pagePath() { return ObjC.unwrap($.NSProcessInfo.processInfo.environment.objectForKey('OVERVIEW_PAGE')) }
function run() {
  $.NSApplication.sharedApplication
  start()
  const wait = isDone => {
    for (let i = 0; i < 200 && !isDone(); i++) $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.1))
    return isDone()
  }
  const inPage = script => web.evaluateJavaScriptCompletionHandler(script, null)
  const front = () => ObjC.unwrap($.NSWorkspace.sharedWorkspace.frontmostApplication.bundleIdentifier)
  const opened = []
  const open = openSession
  openSession = id => { opened.push(id); open(id) }
  const got = ['loads ' + wait(() => isLoaded)]
  try {
    openOverview()
    got.push('shows ' + popover.isShown)
    for (const isOn of [true, false]) {
      inPage("document.getElementById('notify').click()")
      got.push('notify ' + isOn + ' ' + wait(() => notifies() === isOn))
    }
    inPage("webkit.messageHandlers.app.postMessage({ name: 'open', value: '/System/Applications/Calculator.app' })")
    inPage("[...document.querySelectorAll('button')].find(one => one.innerText.startsWith('In a terminal')).click()")
    wait(() => opened.length)
    got.push('opens ' + opened.join(' '), 'closes ' + wait(() => !popover.isShown), 'in front ' + wait(() => front() === 'com.apple.finder'))
  } finally {
    // macOS keeps settings by program, whatever the home folder. These are osascript's own.
    $.NSUserDefaults.standardUserDefaults.removeObjectForKey(NOTIFY)
  }
  return got.join('\n')
}
JS
} > "$TEMP/actions.js"
OVERVIEW_PAGE="$PWD/view/overview.html" osascript -l JavaScript "$TEMP/actions.js" > "$TEMP/got.txt"
cat > "$TEMP/expected.txt" <<'ACTIONS'
loads true
shows true
notify true true
notify false true
opens /System/Library/CoreServices/Finder.app
closes true
in front true
ACTIONS
diff "$TEMP/expected.txt" "$TEMP/got.txt"
echo "The clicks work."
