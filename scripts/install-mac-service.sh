#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ELECTRON_BIN="$APP_DIR/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
PLIST_DIR="$HOME/Library/LaunchAgents"
PLIST_PATH="$PLIST_DIR/com.translate.app.plist"
LOG_PATH="$HOME/Library/Logs/Translate.log"

if [ ! -x "$ELECTRON_BIN" ]; then
  echo "Electron binary tidak ditemukan di: $ELECTRON_BIN"
  echo "Jalankan 'npm install' terlebih dahulu."
  exit 1
fi

mkdir -p "$PLIST_DIR" "$HOME/Library/Logs"

cat > "$PLIST_PATH" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.translate.app</string>
  <key>ProgramArguments</key>
  <array>
    <string>$ELECTRON_BIN</string>
    <string>$APP_DIR</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$APP_DIR</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>StandardOutPath</key>
  <string>$LOG_PATH</string>
  <key>StandardErrorPath</key>
  <string>$LOG_PATH</string>
</dict>
</plist>
EOF

UID_VAL="$(id -u)"
launchctl bootout "gui/$UID_VAL/com.moon.translate" 2>/dev/null || true
launchctl bootout "gui/$UID_VAL/com.translate.app" 2>/dev/null || true
rm -f "$PLIST_DIR/com.moon.translate.plist"
pkill -f "$APP_DIR" 2>/dev/null || true
sleep 0.5
launchctl bootstrap "gui/$UID_VAL" "$PLIST_PATH"

echo "Translate background service aktif di macOS ($PLIST_PATH)."
