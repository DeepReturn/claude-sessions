#!/bin/bash
# TEMPORARY: presses the real icon on a GitHub runner and takes screen pictures.
cd "$(dirname "$0")/.." || exit 1
OUT=$1; mkdir -p "$OUT"
REAL=$HOME
export HOME="$OUT/home" CFFIXED_USER_HOME="$OUT/home"
bash build.sh
mkdir -p "$HOME/.claude/sessions"
F=$(pgrep -x Finder | head -1)
echo "{\"pid\": $F, \"sessionId\": \"cli-f\", \"cwd\": \"/x/shop\", \"name\": \"Evil </script><b>title\", \"status\": \"busy\", \"statusUpdatedAt\": $(($(date +%s)*1000))}" > "$HOME/.claude/sessions/f.json"
"$HOME/Applications/Claude Sessions.app/Contents/MacOS/applet" > "$OUT/app.log" 2>&1 &
APP=$!
sleep 12
cat > "$OUT/do.js" <<'JS'
ObjC.import('Cocoa')
ObjC.bindFunction('CGWindowListCopyWindowInfo', ['id', ['unsigned int', 'unsigned int']])
function run(argv) {
  const [what, a, b] = argv
  const post = e => $.CGEventPost($.kCGHIDEventTap, e)
  if (what === 'windows') {
    const all = ObjC.deepUnwrap($.CGWindowListCopyWindowInfo(1, 0))
    return all.filter(w => w.kCGWindowOwnerPID == a).map(w => 'layer ' + w.kCGWindowLayer + ' ' + JSON.stringify(w.kCGWindowBounds)).join('\n') || 'none'
  }
  if (what === 'consts') return ['NSMinYEdge', 'NSPopoverBehaviorTransient', 'NSEventMaskLeftMouseDown', 'NSEventMaskRightMouseDown', 'NSEventTypeRightMouseDown', 'NSEventModifierFlagControl', 'NSBitmapImageFileTypePNG'].map(n => n + '=' + $[n]).join(' ')
  if (what === 'key') for (const down of [true, false]) { post($.CGEventCreateKeyboardEvent(null, Number(a), down)); delay(0.05) }
  if (what === 'click' || what === 'right' || what === 'control') {
    const at = $.CGPointMake(Number(a), Number(b))
    const [down, up, button] = what === 'right' ? [3, 4, 1] : [1, 2, 0]
    post($.CGEventCreateMouseEvent(null, 5, at, 0)); delay(0.2)
    for (const type of [down, up]) {
      const e = $.CGEventCreateMouseEvent(null, type, at, button)
      if (what === 'control') $.CGEventSetFlags(e, 0x40000)
      post(e); delay(0.08)
    }
  }
}
JS
act() { osascript -l JavaScript "$OUT/do.js" "$@" 2>&1; }
see() { echo "== $1"; act windows "$APP"; screencapture -x "$OUT/$1.png"; }
act consts
POS=$(osascript -e "tell application \"System Events\" to tell (first process whose unix id is $APP) to get {position, size} of menu bar item 1 of menu bar 1" 2>&1)
[[ "$POS" =~ ^[0-9-]+, ]] || POS=$(echo "menu bar 1 failed: $POS" >&2; osascript -e "tell application \"System Events\" to tell (first process whose unix id is $APP) to get {position, size} of menu bar item 1 of menu bar 2" 2>&1)
echo "icon at: $POS"
IFS=', ' read -r X Y W H <<< "$POS"
X=$((X + W / 2)); Y=$((Y + H / 2))
see 0-start
act click $X $Y; sleep 2; see 1-open
act click $X $Y; sleep 2; see 2-press-again-closed
act click $X $Y; sleep 2; act key 53; sleep 1; see 3-escape-closed
act click $X $Y; sleep 2; act key 48; sleep 0.5; see 4-tab-focus
act click 300 500; sleep 1; see 5-outside-closed
act right $X $Y; sleep 1; see 6-right-menu
act key 53; sleep 1
act control $X $Y; sleep 1; see 7-control-menu
act key 53; sleep 1
osascript -e 'tell application "System Events" to tell appearance preferences to set dark mode to true' 2>&1
sleep 2; open "$HOME/Applications/Claude Sessions.app"; sleep 3; see 8-reopen-dark
pgrep -fl 'applet|WebContent' ; ps -o rss= -p "$APP"
act key 53; sleep 1
act right $X $Y; sleep 1; act key 125; act key 36; sleep 2
if kill -0 "$APP" 2>/dev/null; then echo "QUIT FAILED"; kill "$APP"; else echo "quit worked"; fi
cat "$OUT/app.log"
ls "$OUT/home" "$OUT/home/Library" "$REAL/Library/WebKit" 2>&1
rm -rf "$OUT/home"
exit 0
