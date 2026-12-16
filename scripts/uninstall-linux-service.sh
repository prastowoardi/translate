#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ELECTRON_BIN="$APP_DIR/node_modules/electron/dist/electron"

APP_ID="com.translate.app"
APPS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
AUTOSTART_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/autostart"
ICON_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/scalable/apps"

if command -v systemctl >/dev/null 2>&1; then
  systemctl --user stop translate-app.service >/dev/null 2>&1 || true
  systemctl --user reset-failed translate-app.service >/dev/null 2>&1 || true
fi
pkill -f "^$ELECTRON_BIN " >/dev/null 2>&1 || true

rm -f \
  "$APPS_DIR/$APP_ID.desktop" \
  "$AUTOSTART_DIR/$APP_ID.desktop" \
  "$ICON_DIR/$APP_ID.svg"

if command -v node >/dev/null 2>&1 && [ -f "$APP_DIR/src/services/linuxShortcut.js" ]; then
  node -e "require(process.argv[1]).removeGnomeCustomShortcut()" "$APP_DIR/src/services/linuxShortcut.js" >/dev/null 2>&1 || true
fi

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APPS_DIR" >/dev/null 2>&1 || true
fi

echo "Translate launcher & autostart dihentikan dan dihapus dari Linux."
