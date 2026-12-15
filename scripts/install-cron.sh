#!/usr/bin/env bash
# Optional local macOS/Linux background cron installer (if you prefer running on your own machine instead of GitHub Actions).
set -euo pipefail

DIR="$(cd "$(dirname "$0")/.." && pwd)"
NODE_BIN="$(command -v node)"
LOG_FILE="$DIR/data/cron.log"

mkdir -p "$DIR/data"

CRON_TW="40 13 * * 1-5 cd \"$DIR\" && \"$NODE_BIN\" src/cli.mjs auto --session tw >> \"$LOG_FILE\" 2>&1"
CRON_NIGHT="30 22 * * 1-5 cd \"$DIR\" && \"$NODE_BIN\" src/cli.mjs auto --session night >> \"$LOG_FILE\" 2>&1"

(crontab -l 2>/dev/null | grep -v "mimikyu-trading-room" || true; echo "# mimikyu-trading-room"; echo "$CRON_TW"; echo "$CRON_NIGHT") | crontab -

echo "已安裝背景排程（台北時間週一～週五 13:40 台股、22:30 夜盤）："
crontab -l | grep -A2 "mimikyu-trading-room"
