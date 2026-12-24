#!/usr/bin/env bash
# 平台专用 rule-mode mihomo（127.0.0.1:7902）：国内源按规则直连、国外源走 Clash 节点；不改系统全局 Clash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CLASH_DIR="${CLASH_VERGE_DIR:-/root/.local/share/io.github.clash-verge-rev.clash-verge-rev}"
SRC="${CLASH_CONFIG:-$CLASH_DIR/clash-verge.yaml}"
PORT="${PLATFORM_PROXY_PORT:-7902}"
DIR="$ROOT/state/platform_proxy"
BIN="${MIHOMO_BIN:-/usr/bin/verge-mihomo}"
if ss -lnt 2>/dev/null | grep -q "127.0.0.1:$PORT "; then exit 0; fi
mkdir -p "$DIR"; chmod 700 "$DIR"
python3 - "$SRC" "$DIR/config.yaml" "$PORT" <<PY
import sys, yaml
src, dst, port = sys.argv[1], sys.argv[2], int(sys.argv[3])
c = yaml.safe_load(open(src, encoding="utf-8"))
c["mode"] = "rule"
c["mixed-port"] = port
c["port"] = 0
c.pop("socks-port", None)
c["bind-address"] = "127.0.0.1"
c["external-controller"] = ""
c.pop("external-controller-unix", None)
c["profile"] = {"store-selected": False}
c["log-level"] = "warning"
with open(dst, "w", encoding="utf-8") as f:
    yaml.safe_dump(c, f, allow_unicode=True, sort_keys=False)
PY
chmod 600 "$DIR/config.yaml"
for f in Country.mmdb ASN.mmdb geoip.dat geosite.dat; do [ -f "$CLASH_DIR/$f" ] && cp -f "$CLASH_DIR/$f" "$DIR/$f"; done
nohup "$BIN" -d "$DIR" -f "$DIR/config.yaml" >"$DIR/mihomo.log" 2>&1 &
echo $! > "$DIR/mihomo.pid"
for _ in $(seq 1 30); do
  if ss -lnt 2>/dev/null | grep -q "127.0.0.1:$PORT "; then echo "platform proxy started on 127.0.0.1:$PORT"; exit 0; fi
  sleep 0.2
done
echo "platform proxy failed to start" >&2; exit 1
