# API

Base: `http://127.0.0.1:8787`（错误统一 `{ "error": { "code": "...", "message": "..." } }`）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 平台 + 上游 `/health` + scheduler 状态 |
| GET | `/api/sources` | 已发现来源列表（name/title/path/last_status/...） |
| POST | `/api/collect/run` | 手动触发一轮采集（同步等待完成并返回 summary；已有采集返回 409） |
| GET | `/api/runs?limit=20` | 采集历史 |
| GET | `/api/runs/:id` | 单轮详情 + 各源明细 |
| GET | `/api/scheduler/status` | 调度器状态 |
| GET | `/api/items?source=&keyword=&since=&limit=50&offset=0` | 热榜条目 |
| GET | `/api/hits?tier=&source=&watchlist=&keyword=&since=&limit=50&offset=0` | 命中列表（JOIN 后字段：watchlist_name、matched_terms[]、first_seen、last_seen、tier...） |
| GET | `/api/watchlists` | 全部监控词（含 disabled） |
| POST | `/api/watchlists` | 新建；body `{name, includeAny[], contextAny[], excludeAny[], strongMarkers[], actorMarkers[], enabled?}` |
| PUT | `/api/watchlists/:id` | 更新（任意字段） |
| DELETE | `/api/watchlists/:id` | 删除（同时删 hits） |
| GET | `/api/stats/overview` | 来源/条目/命中汇总、hitsByTier、lastRun |
| GET | `/api/stats/sources` | 各源状态、成功/失败次数、平均耗时、最近 total |

## 示例

```bash
curl -s http://127.0.0.1:8787/api/health | jq
curl -s -X POST http://127.0.0.1:8787/api/collect/run | jq
curl -s 'http://127.0.0.1:8787/api/hits?tier=core&limit=20' | jq
```

## 鉴权

默认本地无鉴权；若 `.env` 设置 `ADMIN_TOKEN`，`POST/PUT/DELETE /api/watchlists` 需带 `x-admin-token: <token>`。
