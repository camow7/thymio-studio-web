#!/usr/bin/env bash
# Thymio Studio Web installer for Raspberry Pi OS / Debian / Ubuntu.
# Installs the bridge as a systemd *user* service that starts on boot and serves
# the app on http://<this-machine>:8088 . Re-run any time to update.
set -euo pipefail
cd "$(dirname "$0")"
PORT="${ROBOT_PORT:-8088}"
DEST="$HOME/thymio-studio-web"

say() { printf '\n\033[1;35m==> %s\033[0m\n' "$*"; }

say "Checking python3 + pyserial"
if ! python3 -c 'import serial' 2>/dev/null; then
  sudo apt-get update -qq && sudo apt-get install -y -qq python3-serial
fi

say "Allowing access to the Thymio USB device (udev rule)"
if [ -d /etc/udev/rules.d ]; then
  sudo install -m 644 bridge/99-thymio.rules /etc/udev/rules.d/99-thymio.rules
  sudo udevadm control --reload-rules 2>/dev/null || true
  sudo udevadm trigger --subsystem-match=tty 2>/dev/null || true
fi

say "Copying files to $DEST"
mkdir -p "$DEST"
install -m 644 bridge/robot_bridge.py "$DEST/robot_bridge.py"
install -m 644 dist/thymio-studio-web.html "$DEST/index.html"
if [ ! -f "$DEST/config.json" ]; then
  install -m 644 bridge/config.example.json "$DEST/config.json"
  echo "   Edit $DEST/config.json to set your kids' names and levels."
fi

if command -v systemctl >/dev/null && systemctl --user show-environment >/dev/null 2>&1; then
  say "Installing systemd user service (port $PORT)"
  mkdir -p "$HOME/.config/systemd/user"
  sed "s/ROBOT_PORT=8088/ROBOT_PORT=$PORT/" bridge/thymio-studio-web.service > "$HOME/.config/systemd/user/thymio-studio-web.service"
  systemctl --user daemon-reload
  systemctl --user enable thymio-studio-web >/dev/null
  systemctl --user restart thymio-studio-web
  sudo loginctl enable-linger "$USER" || true   # keep running after logout / start at boot
  sleep 2
  if curl -fs "http://localhost:$PORT/bridge-info" >/dev/null 2>&1; then
    say "Thymio Studio Web is running!"
  else
    echo "Service didn't answer yet - check: journalctl --user -u thymio-studio-web -e"
  fi
else
  say "No systemd user session found. Start it by hand with:"
  echo "   ROBOT_PORT=$PORT python3 $DEST/robot_bridge.py"
fi

IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo
echo "   Open on any phone / tablet / laptop on your Wi-Fi:"
echo "     http://$(hostname).local:$PORT    or    http://${IP:-<this-ip>}:$PORT"
echo "   Plug the Thymio (USB cable or wireless dongle) into this machine."
