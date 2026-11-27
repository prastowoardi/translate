#!/usr/bin/env bash
set -euo pipefail

PLIST_PATH="$HOME/Library/LaunchAgents/com.translate.app.plist"
UID_VAL="$(id -u)"

launchctl bootout "gui/$UID_VAL/com.translate.app" 2>/dev/null || true
launchctl bootout "gui/$UID_VAL/com.moon.translate" 2>/dev/null || true
rm -f "$PLIST_PATH" "$HOME/Library/LaunchAgents/com.moon.translate.plist"

echo "Translate background service dihentikan dan dihapus dari LaunchAgents."
