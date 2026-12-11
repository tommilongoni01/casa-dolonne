#!/bin/bash
# Avvia il raccoglitore della caldaia ogni 10 minuti su questo Mac (anche dopo un riavvio).
set -e
SCRIPT="$(cd "$(dirname "$0")" && pwd)/caldaia.py"
PLIST="$HOME/Library/LaunchAgents/it.casadolonne.caldaia.plist"
[ -f "$HOME/.casa-dolonne/caldaia.json" ] || { echo "Manca ~/.casa-dolonne/caldaia.json (vedi LEGGIMI)"; exit 1; }
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>it.casadolonne.caldaia</string>
  <key>ProgramArguments</key><array><string>/usr/bin/python3</string><string>-I</string><string>$SCRIPT</string></array>
  <key>StartInterval</key><integer>600</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>/dev/null</string>
  <key>StandardErrorPath</key><string>$HOME/.casa-dolonne/caldaia-errori.log</string>
</dict>
</plist>
EOF
launchctl bootout "gui/$(id -u)/it.casadolonne.caldaia" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Raccoglitore attivo: legge la caldaia ogni 10 minuti quando il Mac è allo chalet."
