#!/usr/bin/env bash
# Compila y sube el firmware por Wi-Fi (sin cable). Uso:
#   ./ota.sh [host]      # host = IP del puente (desde WSL "led-bridge.local" no resuelve)
set -euo pipefail
cd "$(dirname "$0")"
HOST="${1:-${BRIDGE_HOST:-led-bridge.local}}"
PIO="${PIO:-$(command -v pio || echo "$HOME/.local/bin/pio")}"
PASS="$(sed -n 's/^#define OTA_PASSWORD "\(.*\)"/\1/p' src/secrets.h)"
[ -n "$PASS" ] || { echo "Falta OTA_PASSWORD en src/secrets.h" >&2; exit 1; }

"$PIO" run
echo "Subiendo a http://$HOST/update ..."
curl -sS --fail -u "admin:$PASS" -F "firmware=@.pio/build/esp32dev/firmware.bin" "http://$HOST/update"
echo "Listo. Estado: curl http://$HOST/   ·   Log: curl http://$HOST/log"
