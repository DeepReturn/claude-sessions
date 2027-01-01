#!/bin/bash
# TEMPORARY: presses the real icon on a GitHub runner and takes screen pictures.
cd "$(dirname "$0")/.." || exit 1
OUT=$1; mkdir -p "$OUT"
REAL=$HOME
export HOME="$OUT/home" CFFIXED_USER_HOME="$OUT/home"
cp app.js "$OUT/app.js.saved"
sed -i '' "s/^        if (isRight) showQuitMenu/        console.log('press', isRight, Number(\$.NSEvent.pressedMouseButtons), \$.NSApplication.sharedApplication.currentEvent.isNil() ? 'nil' : Number(\$.NSApplication.sharedApplication.currentEvent.type))\n&/" app.js
bash build.sh
cp "$OUT/app.js.saved" app.js
mkdir -p "$HOME/.claude/sessions"
F=$(pgrep -x Finder | head -1)
echo "{\"pid\": $F, \"sessionId\": \"cli-f\", \"cwd\": \"/x/shop\", \"name\": \"Evil </script><b>title\", \"status\": \"busy\", \"statusUpdatedAt\": $(($(date +%s)*1000))}" > "$HOME/.claude/sessions/f.json"
{ cat ../session-board/collect.js; sed 's/^function run()/function start()/' app.js; cat <<'JS'
function pagePath() { return ObjC.unwrap($.NSProcessInfo.processInfo.environment.objectForKey('OVERVIEW_PAGE')) }
function run() {
  const out = []
  const spin = n => { for (let i = 0; i < n * 10; i++) $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.1)) }
  const step = (name, f) => { try { out.push(name + ': ' + f()) } catch (e) { out.push(name + ' FAILED: ' + e.message + ' | ' + e.line + ' | ' + e.stack) } }
  $.NSApplication.sharedApplication
  step('consts', () => [$.WKUserScriptInjectionTimeAtDocumentStart, $.NSMinYEdge, $.NSEventMaskRightMouseDown, $.NSPopoverBehaviorTransient].join())
  step('start', () => start())
  step('load', () => { spin(5); return isLoaded })
  step('open', () => { openOverview(); return popover.isShown })
  step('spin', () => { spin(2); return popover.isShown })
  step('eval', () => { let got = 'none'; web.evaluateJavaScriptCompletionHandler('1+1', (r, e) => { got = ObjC.unwrap(r) }); spin(2); return got })
  step('eval nil', () => { web.evaluateJavaScriptCompletionHandler('document.title = "x"', ignore); spin(1); return ObjC.unwrap(web.title) })
  step('shot', () => { let got = 'none'; web.takeSnapshotWithConfigurationCompletionHandler($(), (image, e) => { got = image.isNil() ? 'nil' : image.size.width + 'x' + image.size.height }); spin(3); return got })
  step('frame', () => JSON.stringify(item.button.window.frame))
  return out.join('\n')
}
JS
} > "$OUT/steps.js"
OVERVIEW_PAGE="$PWD/view/overview.html" osascript -l JavaScript "$OUT/steps.js" 2>&1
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
see() {
  echo "== $1"; act windows "$APP"; screencapture -x "$OUT/$1.png"
  sips -Z 1000 -s format jpeg -s formatOptions 50 "$OUT/$1.png" --out "$OUT/$1.jpg" > /dev/null
  echo "PICTURE $1.jpg $(base64 -i "$OUT/$1.jpg" | tr -d '\n')"
}
osascript -e "tell application \"System Events\" to tell (first process whose unix id is $APP) to get value of static texts of windows" 2>&1
osascript -e "tell application \"System Events\" to tell (first process whose unix id is $APP) to get {description, position, size} of menu bar items of menu bars" 2>&1
act consts
POS=$(osascript -e "tell application \"System Events\" to tell (first process whose unix id is $APP) to get {position, size} of menu bar item 1 of menu bar 2" 2>&1)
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
act click 300 500; sleep 1; see 7b-menu-closed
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
