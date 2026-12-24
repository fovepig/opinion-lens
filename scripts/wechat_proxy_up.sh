#!/usr/bin/env bash
# 为微信公众号采集启动独立的 mihomo(Clash) 实例：仅本机 127.0.0.1:7901，全部流量走指定 Clash 节点。
# 不改动系统现有 Clash Verge 配置（其规则会把 sogou.com 按 GEOIP CN 走 DIRECT）。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
CLASH_DIR="${CLASH_VERGE_DIR:-/root/.local/share/io.github.clash-verge-rev.clash-verge-rev}"
SRC="${CLASH_CONFIG:-$CLASH_DIR/clash-verge.yaml}"
NODE="${WECHAT_PROXY_NODE:-香港01⚡IEPL}"
PORT="${WECHAT_PROXY_PORT:-7901}"
DIR="$ROOT/state/wechat_proxy"
BIN="${MIHOMO_BIN:-/usr/bin/verge-mihomo}"

if ss -lnt 2>/dev/null | grep -q "127.0.0.1:$PORT "; then
  echo "wechat proxy already listening on 127.0.0.1:$PORT"
  exit 0
fi

if [ ! -f "$SRC" ]; then
  echo "clash config not found: $SRC" >&2
  exit 1
fi

mkdir -p "$DIR"
chmod 700 "$DIR"
python3 - "$SRC" "$DIR/config.yaml" "$NODE" "$PORT" <<'PY'
import sys, yaml
src, dst, node, port = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
c = yaml.safe_load(open(src, encoding='utf-8'))
names = {p.get('name') for p in (c.get('proxies') or [])}
if node not in names:
    raise SystemExit(f'proxy node not found: {node}')
c['mode'] = 'rule'
c['mixed-port'] = port
c['port'] = 0
c.pop('socks-port', None)
c['bind-address'] = '127.0.0.1'
c['external-controller'] = ''
c.pop('external-controller-unix', None)
c['profile'] = {'store-selected': False}
c['log-level'] = 'warning'
c['rules'] = [f'MATCH,{node}']
with open(dst, 'w', encoding='utf-8') as f:
    yaml.safe_dump(c, f, allow_unicode=True, sort_keys=False)
PY
chmod 600 "$DIR/config.yaml"

for f in Country.mmdb ASN.mmdb geoip.dat geosite.dat; do
  [ -f "$CLASH_DIR/$f" ] && cp -f "$CLASH_DIR/$f" "$DIR/$f"
done

if [ ! -x "$BIN" ]; then
  echo "mihomo binary not found: $BIN" >&2
  exit 1
fi

nohup "$BIN" -d "$DIR" -f "$DIR/config.yaml" >"$DIR/mihomo.log" 2>&1 &
echo $! > "$DIR/mihomo.pid"

for _ in $(seq 1 30); do
  if ss -lnt 2>/dev/null | grep -q "127.0.0.1:$PORT "; then
    echo "wechat proxy started on 127.0.0.1:$PORT via $NODE"
    exit 0
  fi
  sleep 0.2
done
echo "wechat proxy failed to start; see $DIR/mihomo.log" >&2
exit 1
