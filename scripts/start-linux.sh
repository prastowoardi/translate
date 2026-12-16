#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ELECTRON_BIN="$APP_DIR/node_modules/electron/dist/electron"
SANDBOX_BIN="$APP_DIR/node_modules/electron/dist/chrome-sandbox"

if [ ! -x "$ELECTRON_BIN" ]; then
  if [ -f "$APP_DIR/node_modules/electron/install.js" ]; then
    echo "Mengunduh binary Electron untuk Linux..."
    node "$APP_DIR/node_modules/electron/install.js"
  else
    echo "Electron belum terpasang. Menjalankan npm install..."
    npm --prefix "$APP_DIR" install
  fi
fi

if [ ! -x "$ELECTRON_BIN" ]; then
  echo "Electron binary tidak ditemukan di: $ELECTRON_BIN" >&2
  exit 1
fi

EXTRA_FLAGS=()
# On Linux distros with restricted user namespaces (e.g. Ubuntu 24.04+), Electron
# falls back to chrome-sandbox which must be root-owned with mode 4755.
if [ ! -u "$SANDBOX_BIN" ] || [ "$(stat -c '%u' "$SANDBOX_BIN" 2>/dev/null || echo 1)" != "0" ]; then
  EXTRA_FLAGS+=(--no-sandbox)
fi

cd "$APP_DIR"
exec "$ELECTRON_BIN" "${EXTRA_FLAGS[@]}" "$APP_DIR" "$@"
