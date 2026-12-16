#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
SOCK_PATH="${XDG_RUNTIME_DIR:-/tmp}/com.translate.app.sock"

if [ -S "$SOCK_PATH" ]; then
  if command -v nc >/dev/null 2>&1; then
    if printf 'trigger\n' | nc -U -w 1 "$SOCK_PATH" >/dev/null 2>&1; then
      exit 0
    fi
  elif command -v python3 >/dev/null 2>&1; then
    if python3 -c "import socket,sys; s=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM); s.settimeout(1); s.connect(sys.argv[1]); s.sendall(b'trigger\n'); s.close()" "$SOCK_PATH" >/dev/null 2>&1; then
      exit 0
    fi
  fi
fi

exec /usr/bin/env bash "$APP_DIR/scripts/start-linux.sh" --trigger-translate
