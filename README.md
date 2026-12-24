# 舆镜 OpinionLens · 通用舆情监控平台

通用（不再针对单一目标）的 Node.js 舆情/热榜监控平台，数据源统一走自托管的
[HelTi/daily-hot-api](https://github.com/HelTi/daily-hot-api)（60+ 平台官方热榜接口）。

- 后端：Node 24 + TypeScript + Fastify 5 + `node:sqlite`（内置 SQLite，免原生编译）
- 前端：Vite + React + TypeScript（全新深色 Dashboard，5 个页面）
- 上游：daily-hot-api v0.8.0 @ `127.0.0.1:6689`（MongoDB 容器 + Redis + 本机 Clash 代理）
- 调度：每 10 分钟采集全量来源（64 个官方热榜 + 微信公众号轮询 = 65 源），单源故障自动隔离
- 默认**不预置任何监控词**；在界面「监控词」中新建即可（通用规则，见下）

## 快速开始

```bash
cd /root/Desktop/opinion-platform

bash scripts/upstream-up.sh        # Redis + Mongo 容器 + daily-hot-api
pnpm install && pnpm build        # 首次
pnpm start                        # 或 systemctl start opinion-platform
```

打开：
- 本机：**http://127.0.0.1:8787/**
- 局域网/宿主机：**http://<本机IP>:8787/**（`.env` 默认 `HOST=0.0.0.0`）

## 界面

- **总览**：态势卡片、采集趋势柱状图、命中分级环形图、最新命中、数据源健康
- **命中线索**：按等级/来源/关键词筛选 + 分页；顶部全局搜索直达
- **数据源**：64 个来源状态、成功率、平均耗时；支持一键「立即采集全部来源」
- **采集记录**：每轮采集卡片 + 来源明细
- **监控词**：新建/编辑/删除（主体词 / 上下文 / 强标识 / Actor / 排除词）

截图：`docs/dashboard_overview.png`、`docs/dashboard_watchlists.png`、`docs/dashboard_hits.png`。

## 监控词规则（通用）

| 命中条件 | tier |
|---|---|
| 命中 `strongMarkers` 任一（强标识：专有文件名 / 哈希 / 唯一 URL） | `core` |
| 命中 `includeAny`（主体词）且命中 `contextAny`（上下文词） | `related` |
| 未命中主体词，但命中 `actorMarkers` + `contextAny` | `actor` |
| 命中 `excludeAny` | 直接 `noise`（否决） |

- 每轮采集都会对**全部条目**重新计算（包括新增/修改/删除监控词后的下一轮），因此新增监控词后无需等待新条目出现。
- `hits` 按 `(item_id, watchlist_id)` 唯一；`first_seen` 首次命中、`last_seen` 最近命中。
- 示例：主体词 `某品牌, 英文名`；上下文 `数据泄露, 泄露, leak, 投诉, 召回`；强标识 `专有文件名, infohash, rentry 路径`；Actor `某组织别名`。

## 数据流

1. `scheduler`（node-cron，`*/10 * * * *`）或 `POST /api/collect/run` 触发。
2. `GET /hot-lists/all` → 刷新 `sources`；并发（默认 5）`GET /hot-lists/:source?limit=50`。
3. `normalizer` 统一 `HotItem`（source/itemKey/title/desc/hot/url/rank/...）。
4. `snapshots` 记录每源每轮 hash/updateTime/total；仅 hash 变化时保存 zlib 压缩 raw。
5. `hot_items` 按 `(source,item_key)` upsert；`hits` 由 classifier + watchlists 生成。
6. **微信公众号轮询**（作为采集源之一）：
   - 用启用监控词的 `includeAny` 主体词调用搜狗微信搜索
   - 结果先做**标题匹配**（默认仅标题），命中后再抓取 `mp.weixin.qq.com` 文章页
   - 落地本地网页镜像/取证：`data/mirrors/wechat/<itemKey>/page.html`、`text.txt`、`meta.json`（含 url/finalUrl/httpStatus/fetchedAt/sha256/正文长度/文中链接）、`screenshot.png`（可选）
   - 写入 `hot_items(source=wechat)` + `hits`（告警）
7. 新 `core` 命中可 POST 到 `ALERT_WEBHOOK_URL`（可选）。

## 上游与代理

- `daily-hot-api.service` 设置了：
  `HTTP_PROXY/HTTPS_PROXY/http_proxy/https_proxy=http://127.0.0.1:7899`（本机 Clash HTTP 代理），
  `NO_PROXY=127.0.0.1,localhost,::1`。境外源（github / hackernews / v2ex / hostloc 等）因此可访问。
- 实测（2026-12-23）：**60 / 64 源成功**（加代理前 57/64）。
  仍失败的 4 个：`coolapk` 403、`hostloc` HTML 解析异常、`nytimes` 网络错误、`xinyu` 503；
  `huxiu` / `kuaishou` 返回空（empty）。均按源记录 error/empty，不影响其他源。
- 若 Clash 端口不同，修改 `ops/daily-hot-api.service` 中 4 个 proxy 环境变量并重启即可。

## 高可用/可靠性

- systemd：两个服务均 `Restart=always`、`StartLimitIntervalSec=0`；`daily-hot-api` 启动前确保 Redis + Mongo 容器运行；`opinion-platform` 启动前最多等上游 30s。
- 采集：单源失败不中断；每源最多重试 1 次；每轮约 3–20s；SQLite WAL。
- 数据：每日 03:30 自动 `sqlite3 .backup` 到 `data/backups/`（保留 14 天）；`scripts/backup-db.sh`。
- 健康：`GET /api/health` 聚合平台 + 上游 + 调度器状态；浏览器侧边栏实时显示。
- 失败隔离：单源 error/empty 只影响该源状态与统计，不阻塞其余源/hits 写入。

## 配置（.env）

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` / `HOST` | 8787 / 0.0.0.0 | 平台监听 |
| `UPSTREAM_BASE` | http://127.0.0.1:6689 | daily-hot-api |
| `DB_PATH` | `<root>/data/platform.db` | SQLite |
| `COLLECT_CRON` | `*/10 * * * *` | 采集 cron |
| `COLLECT_ON_START` | true | 启动后立即采集 |
| `COLLECT_CONCURRENCY` | 5 | 并发 |
| `COLLECT_LIMIT` | 50 | 每源条数 |
| `ENABLED_SOURCES` / `DISABLED_SOURCES` | 空（全部） | 来源筛选（逗号分隔） |
| `ALERT_WEBHOOK_URL` | 空 | 新 core 命中 webhook |
| `ADMIN_TOKEN` | 空 | 设置后写接口需 `x-admin-token` |
| `WECHAT_SEARCH_API` / `WECHAT_API_KEY` | 空 | 微信公众号查询的外部 API（可选） |

上游配置：`ops/upstream/.env`（PORT=6689、Mongo/Redis、CACHE_TTL=300、SCHEDULER_AUTO_START=false、ADMIN_MODE=off）。

## API

详见 `docs/api.md`。常用：
`/api/health`、`/api/sources`、`POST /api/collect/run`、`/api/runs(/:id)`、`/api/items`、`/api/hits`、`/api/watchlists` CRUD、`/api/stats/overview|sources`。

## 常用命令

```bash
pnpm test / pnpm typecheck / pnpm build
pnpm dev                          # API + Vite dev
bash scripts/smoke.sh             # 端到端验证
bash scripts/backup-db.sh         # 手动备份
journalctl -u opinion-platform -f
```

## 目录

```
opinion-platform/
├── apps/api/          Fastify + SQLite + services/routes + tests
├── apps/web/          Vite + React Dashboard
├── packages/shared/   共享类型
├── scripts/           upstream-up/down、dev、smoke、backup-db
├── ops/               upstream .env、两个 systemd unit
├── data/              platform.db、backups/
├── docs/              architecture.md、api.md、截图
└── README.md
```

## 下一阶段（未做）

文章全文抓取、微信嵌套/引用/转载图（QuoteEdge）、Cluster 去重与溯源、暗网监控、与现有 Python 监控数据桥接。
参考 `/root/Desktop/延锋舆情监控_20261222/reports/opinion_monitoring_platform_architecture_20261223.md`。
