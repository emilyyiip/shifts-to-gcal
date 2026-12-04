#!/bin/bash
# Installs a macOS LaunchAgent that runs sync.py every 15 minutes (and at login).
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
PY="$DIR/.venv/bin/python"
LABEL="com.local.shifts-to-gcal"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
INTERVAL="${1:-900}"

[ -x "$PY" ] || { echo "Run setup first: python3 -m venv .venv && .venv/bin/pip install -r requirements.txt"; exit 1; }

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$PY</string><string>$DIR/sync.py</string></array>
  <key>WorkingDirectory</key><string>$DIR</string>
  <key>StartInterval</key><integer>$INTERVAL</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$DIR/sync.log</string>
  <key>StandardErrorPath</key><string>$DIR/sync.log</string>
</dict>
</plist>
EOF

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Installed. Syncing every $INTERVAL seconds. Log: $DIR/sync.log"
echo "To remove: launchctl bootout gui/\$(id -u)/$LABEL && rm $PLIST"
