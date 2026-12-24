#!/usr/bin/env bash
# 端到端 smoke：上游健康 -> 平台健康 -> 来源数 -> 触发一轮采集 -> 命中/统计
set -euo pipefail
UP=http://127.0.0.1:6689
PLAT=http://127.0.0.1:8787
C() { curl -sS --noproxy '*' --max-time 120 "$@"; }

echo "== upstream health"
C "$UP/health" | jq -c '{status, redis: .checks.redis}'
echo "== upstream sources"
C "$UP/hot-lists/all" | jq -c '{count, sample: [.routes[0:5][].name]}'
echo "== platform health"
C "$PLAT/api/health" | jq -c '{status, upstream: .upstream.ok, scheduler: .scheduler}'
echo "== platform sources"
C "$PLAT/api/sources" | jq -c '{count: (.items | length)}'
echo "== run collection"
C -X POST "$PLAT/api/collect/run" | jq -c '{runId, sourceCount, okCount, errorCount, itemCount, newItemCount, hitCount, newHitCount}'
echo "== overview"
C "$PLAT/api/stats/overview" | jq -c '{sourcesTotal, sourcesEnabled, itemsTotal, itemsToday, hitsTotal, hitsToday, hitsByTier}'
echo "== latest hits (top 5)"
C "$PLAT/api/hits?limit=5" | jq -c '{total, items: [.items[] | {tier, source, title, matched_terms}]}'
