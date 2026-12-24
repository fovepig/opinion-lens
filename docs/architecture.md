# 架构说明

```
daily-hot-api (NestJS, :6689)
  GET /hot-lists/all       →  64 sources
  GET /hot-lists/:source   →  {data:[{id,title,desc,hot,url,mobileUrl}]}
            │
            ▼
apps/api/src/services/dailyhot.client.ts (fetch + timeout)
            │
            ▼
collector.ts ──► repo.ts (SQLite: node:sqlite, WAL)
   │                 ├─ sources / runs / source_runs
   │                 ├─ snapshots (hash + 条件压缩 raw)
   │                 └─ hot_items (source,item_key 唯一)
   │
   └─► classifier.ts + watchlists → hits
            │
            ▼
routes/(health|sources|collect|runs|items|hits|stats|watchlists)
            │
            ▼
apps/web (React Dashboard, Vite)  ◄─ served by Fastify static (prod)
```

## 模块

- `config.ts`：环境变量加载（`process.loadEnvFile` 读 `.env`；无 dotenv 依赖）。
- `db/migrations.ts`：`openDb()` 建立 SQLite WAL 连接并建表；`db/schema.ts` 定义 schema。
- `db/repo.ts`：全部 SQL 封装；`upsertItem` 返回 `{id,isNew,titleChanged}`；`syncHits` 处理 hits 幂等更新。
- `services/dailyhot.client.ts`：上游 HTTP 客户端（`AbortSignal.timeout`）。
- `services/collector.ts`：并发 worker pool（≤ `COLLECT_CONCURRENCY`）；单源失败不中断；写 snapshots/items/hits；发 webhook。
- `services/classifier.ts`：通用分类器（strongMarkers→core；includeAny+contextAny→related；actorMarkers+contextAny→actor；excludeAny 否决），不针对特定目标。
- `services/scheduler.ts`：node-cron 调度；`collectOnStart` 启动后立即一轮；与手动采集共用 `collector.inFlight` 互斥。
- `routes/*`：REST 路由，zod 校验参数；错误统一 `{error:{code,message}}`。

## 数据表

见 `apps/api/src/db/schema.ts`。主要关系：

- `hot_items(source,item_key)` 唯一；`hits(item_id,watchlist_id)` 唯一；
- `hits` JOIN `hot_items` / `watchlists` 得到 API 的 `HitView`；
- `snapshots` 按 `source, fetched_at` 索引；raw 只存变化版本（`raw_zlib`）。

## 行为约定

- 每个 item **每轮都重新分类**（覆盖新增/修改的 watchlist）；只有首次匹配才 `newHitCount++`。
- `runs` 里的 `hit_count` 是当轮匹配数（含旧命中），`new_hit_count` 是新插入命中数。
- 上游 `payload.message` 非空且 data 为空 → 该源 `status='error'`；data 非空但为空数组 → `empty`。
- 列表接口统一 `{total, items}`；支持 `limit/offset/source/keyword/since/tier/watchlist`。

## 后续（未在本期）

按 `reports/opinion_monitoring_platform_architecture_20261223.md` 扩展：
- 全文抓取 + 文章嵌套/引用/转载图（QuoteEdge）
- Cluster 级去重 + 溯源
- 暗网隔离采集
- 与现有 Python 舆情/资产监控的数据桥接（ingest API）
