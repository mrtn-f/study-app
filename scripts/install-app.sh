#!/bin/sh
# Installs the freshly built app (release/mac-arm64/MyStudy.app, from `npm run app:build`) into /Applications:
# quits the running copy, replaces it, signs it ad hoc (needed on Apple Silicon, no Apple developer account) and opens it.
# Your data is not touched (it lives in ~/Library/Application Support/MyStudy/data).
set -e
cd "$(dirname "$0")/.."
SRC="release/mac-arm64/MyStudy.app"
DEST="/Applications/MyStudy.app"
[ -d "$SRC" ] || { echo "No build found at $SRC — run: npm run app:build"; exit 1; }

if pgrep -xq MyStudy; then
  echo "Quitting the running MyStudy…"
  osascript -e 'tell application "MyStudy" to quit' >/dev/null 2>&1 || true
  i=0; while pgrep -xq MyStudy && [ $i -lt 20 ]; do sleep 0.5; i=$((i+1)); done
fi

rm -rf "$DEST"
ditto "$SRC" "$DEST"
codesign --force --deep --sign - "$DEST" >/dev/null 2>&1
xattr -dr com.apple.quarantine "$DEST" 2>/dev/null || true
VERSION=$(defaults read "$DEST/Contents/Info.plist" CFBundleShortVersionString)
echo "Installed MyStudy $VERSION → $DEST"
open "$DEST"
