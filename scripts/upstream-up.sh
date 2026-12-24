#!/usr/bin/env bash
# 启动 daily-hot-api 上游及其依赖（Redis、MongoDB 容器）
set -euo pipefail
ROOT=/root/Desktop/opinion-platform
cd "$ROOT"

if ! redis-cli ping >/dev/null 2>&1; then
  redis-server --daemonize yes --bind 127.0.0.1 --port 6379 >/dev/null 2>&1 || true
fi
if ! docker ps --format '{{.Names}}' | grep -qx opinion-mongo; then
  if docker ps -a --format '{{.Names}}' | grep -qx opinion-mongo; then
    docker start opinion-mongo >/dev/null
  else
    docker run -d --name opinion-mongo --restart unless-stopped \
      -p 127.0.0.1:27017:27017 -v opinion-mongo-data:/data/db mongo:6.0 >/dev/null
  fi
fi
sleep 2

if ! curl -sf --noproxy '*' http://127.0.0.1:6689/health >/dev/null 2>&1; then
  daily-hot-api start -d --config "$ROOT/ops/upstream/.env" --home "$ROOT/ops/upstream/state" >/dev/null
  for _ in $(seq 1 20); do
    curl -sf --noproxy '*' http://127.0.0.1:6689/health >/dev/null 2>&1 && break
    sleep 1
  done
fi
if curl -sf --noproxy '*' http://127.0.0.1:6689/health >/dev/null 2>&1; then
  echo "upstream OK: http://127.0.0.1:6689"
else
  echo "upstream NOT ready" >&2
  exit 1
fi
