#!/usr/bin/env bash
# SQLite 在线备份（.backup，WAL 安全），保留最近 14 天
set -euo pipefail
ROOT=/root/Desktop/opinion-platform
DB="$ROOT/data/platform.db"
OUT="$ROOT/data/backups"
mkdir -p "$OUT"
TS=$(date +%Y%m%d_%H%M%S)
if [[ -f "$DB" ]]; then
  sqlite3 "$DB" ".backup '$OUT/platform-$TS.db'"
  find "$OUT" -name 'platform-*.db' -mtime +14 -delete
  echo "[$(date '+%F %T')] backup ok: platform-$TS.db ($(du -h "$OUT/platform-$TS.db" | cut -f1))"
else
  echo "db not found: $DB" >&2
  exit 1
fi
