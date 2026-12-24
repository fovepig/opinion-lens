#!/usr/bin/env bash
# 停止 daily-hot-api 上游；默认不删数据（加 --with-deps 同时停 mongodb 容器）
set -euo pipefail
ROOT=/root/Desktop/opinion-platform
daily-hot-api stop --home "$ROOT/ops/upstream/state" >/dev/null 2>&1 || true
if [[ "${1:-}" == "--with-deps" ]]; then
  docker stop opinion-mongo >/dev/null 2>&1 || true
fi
echo "upstream stopped"
