#!/bin/bash
# Builds "Claude Sessions.app" into ~/Applications with what macOS ships.
set -e
# Not tested on anything older.
if [ "$(sw_vers -productVersion | cut -d. -f1)" -lt 14 ]; then
  echo "Claude Sessions needs macOS 14 or later. This Mac has $(sw_vers -productVersion)." >&2
  exit 1
fi
cd "$(dirname "$0")"
APP="$HOME/Applications/Claude Sessions.app"; TMP=$(mktemp -d); trap 'rm -r "$TMP"' EXIT
cat ../session-board/collect.js app.js > "$TMP/sessions.js"
osacompile -l JavaScript -s -o "$TMP/a.app" "$TMP/sessions.js"
P="$TMP/a.app/Contents/Info.plist"
plutil -replace LSUIElement -bool true "$P"
plutil -replace CFBundleIdentifier -string local.claude-sessions "$P"
plutil -replace CFBundleName -string "Claude Sessions" "$P"
plutil -remove CFBundleIconName "$P" 2>/dev/null || true
rm -f "$TMP/a.app/Contents/Resources/Assets.car"
cp view/overview.html "$TMP/a.app/Contents/Resources/"
mkdir "$TMP/i.iconset"
osascript -l JavaScript - "$TMP/big.png" <<'JS'
ObjC.import('Cocoa')
function run(argv) {
  const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(null, 1024, 1024, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0)
  $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep))
  $.NSColor.colorWithSRGBRedGreenBlueAlpha(0.85, 0.46, 0.34, 1).setFill
  $.NSBezierPath.bezierPathWithRoundedRectXRadiusYRadius($.NSMakeRect(100, 100, 824, 824), 185, 185).fill
  $.NSColor.whiteColor.setFill
  for (const [y, w] of [[610, 420], [470, 420], [330, 280]]) {
    $.NSBezierPath.bezierPathWithOvalInRect($.NSMakeRect(250, y, 84, 84)).fill
    $.NSBezierPath.bezierPathWithRoundedRectXRadiusYRadius($.NSMakeRect(380, y + 12, w, 60), 30, 30).fill
  }
  rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $()).writeToFileAtomically(argv[0], true)
}
JS
for s in 16 32 128 256 512; do
  sips -z $s $s "$TMP/big.png" --out "$TMP/i.iconset/icon_${s}x${s}.png" >/dev/null
  sips -z $((s*2)) $((s*2)) "$TMP/big.png" --out "$TMP/i.iconset/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$TMP/i.iconset" -o "$TMP/a.app/Contents/Resources/applet.icns"
codesign --force -s - "$TMP/a.app"
[ ! -e "$APP" ] || rm -r "$APP"
ditto "$TMP/a.app" "$APP"
echo "Built $APP"
