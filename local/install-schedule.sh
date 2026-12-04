#!/bin/bash
# macOS: run `sync` every 30 minutes (and at login) while your Mac is awake.
set -euo pipefail
DIR="$(cd "$(dirname "$0")/.." && pwd)"
NODE="$(command -v node)"
LABEL="com.local.shifts-to-gcal"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
INTERVAL="${1:-1800}"

[ -n "$NODE" ] || { echo "Node.js not found on PATH."; exit 1; }

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$NODE</string><string>$DIR/local/cli.mjs</string><string>sync</string></array>
  <key>WorkingDirectory</key><string>$DIR</string>
  <key>StartInterval</key><integer>$INTERVAL</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$DIR/local/.data/sync.log</string>
  <key>StandardErrorPath</key><string>$DIR/local/.data/sync.log</string>
</dict>
</plist>
EOF

mkdir -p "$DIR/local/.data"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Scheduled every $INTERVAL seconds. Log: local/.data/sync.log"
echo "Stop with: launchctl bootout gui/\$(id -u)/$LABEL && rm $PLIST"
