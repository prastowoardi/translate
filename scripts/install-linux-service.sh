#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
START_SCRIPT="$APP_DIR/scripts/start-linux.sh"
ELECTRON_BIN="$APP_DIR/node_modules/electron/dist/electron"

APP_ID="com.translate.app"
APPS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
AUTOSTART_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/autostart"
ICON_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/scalable/apps"
ICON_PATH="$ICON_DIR/$APP_ID.svg"
DESKTOP_PATH="$APPS_DIR/$APP_ID.desktop"
AUTOSTART_PATH="$AUTOSTART_DIR/$APP_ID.desktop"
STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/translate"
LOG_PATH="$STATE_DIR/translate.log"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js tidak ditemukan. Install Node.js terlebih dahulu." >&2
  exit 1
fi

if [ ! -d "$APP_DIR/node_modules" ]; then
  echo "Menjalankan npm install..."
  npm --prefix "$APP_DIR" install
elif [ ! -x "$ELECTRON_BIN" ] && [ -f "$APP_DIR/node_modules/electron/install.js" ]; then
  echo "Mengunduh binary Electron..."
  node "$APP_DIR/node_modules/electron/install.js"
fi

if [ ! -x "$ELECTRON_BIN" ]; then
  echo "Electron binary tidak ditemukan di: $ELECTRON_BIN" >&2
  exit 1
fi

chmod +x "$START_SCRIPT" "$APP_DIR/scripts/trigger-linux.sh" "$APP_DIR/scripts/uninstall-linux-service.sh" "$APP_DIR/scripts/linux_paste.py" 2>/dev/null || true

mkdir -p "$APPS_DIR" "$AUTOSTART_DIR" "$ICON_DIR" "$STATE_DIR"

cat > "$ICON_PATH" <<'EOF'
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect x="8" y="8" width="48" height="40" rx="10" fill="#6366f1" stroke="#ffffff" stroke-width="3"/>
  <path d="M18 48 L14 57 L26 48 Z" fill="#6366f1" stroke="#ffffff" stroke-width="3" stroke-linejoin="round"/>
  <rect x="14" y="45" width="14" height="5" fill="#6366f1"/>
  <path d="M21 21 H43 M32 16 V21 M25 22 L38 37 M39 22 L26 37" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
</svg>
EOF

write_desktop_file() {
  local target_path="$1"
  local is_autostart="${2:-false}"
  cat > "$target_path" <<EOF
[Desktop Entry]
Type=Application
Name=Translate
Comment=Floating translator dengan Gemini AI
Exec=/usr/bin/env bash "$START_SCRIPT"
Path=$APP_DIR
Icon=$APP_ID
Terminal=false
Categories=Utility;
StartupNotify=false
X-GNOME-Autostart-enabled=true
EOF
  if [ "$is_autostart" = "true" ]; then
    echo "X-GNOME-Autostart-Delay=2" >> "$target_path"
  fi
  chmod 0644 "$target_path"
}

write_desktop_file "$DESKTOP_PATH" false
write_desktop_file "$AUTOSTART_PATH" true

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APPS_DIR" >/dev/null 2>&1 || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -f -t "${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor" >/dev/null 2>&1 || true
fi

# Restart running instance if any
if command -v systemctl >/dev/null 2>&1; then
  systemctl --user stop translate-app.service >/dev/null 2>&1 || true
  systemctl --user reset-failed translate-app.service >/dev/null 2>&1 || true
fi
pkill -f "^$ELECTRON_BIN " >/dev/null 2>&1 || true
sleep 0.4

if command -v systemd-run >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
  systemd-run --user \
    --unit=translate-app \
    --collect \
    --description="Translate (Gemini AI)" \
    --property="WorkingDirectory=$APP_DIR" \
    --property="KillMode=process" \
    --property="StandardOutput=append:$LOG_PATH" \
    --property="StandardError=append:$LOG_PATH" \
    /usr/bin/env bash "$START_SCRIPT" >/dev/null
  sleep 1.2
  APP_PID="$(systemctl --user show -p MainPID --value translate-app.service 2>/dev/null || echo 0)"
  if [ "${APP_PID:-0}" -le 0 ] || ! kill -0 "$APP_PID" >/dev/null 2>&1; then
    echo "Gagal menjalankan Translate. Cek log di: $LOG_PATH" >&2
    cat "$LOG_PATH" >&2 || true
    exit 1
  fi
else
  nohup /usr/bin/env bash "$START_SCRIPT" >"$LOG_PATH" 2>&1 </dev/null &
  APP_PID=$!
  sleep 1.2
  if ! kill -0 "$APP_PID" >/dev/null 2>&1; then
    echo "Gagal menjalankan Translate. Cek log di: $LOG_PATH" >&2
    cat "$LOG_PATH" >&2 || true
    exit 1
  fi
fi

echo "Translate berhasil dipasang dan dijalankan di Linux!"
echo "- Launcher menu : $DESKTOP_PATH"
echo "- Autostart     : $AUTOSTART_PATH"
echo "- Icon          : $ICON_PATH"
echo "- Log           : $LOG_PATH"
echo "- PID           : $APP_PID"
