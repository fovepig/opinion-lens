# 架构说明

```mermaid
flowchart LR
  subgraph 外部数据源
    DH[daily-hot-api :6689<br/>64 个官方热榜源]
    CS[自定义搜索 / 情报源]
    WX[微信公众号 / 搜狗微信]
  end
  API[Fastify API :8787]
  subgraph 服务层
    AUTH[SSO / API Token / 角色权限]
    COL[Collector 采集调度]
    CLS[监控词分类器]
    EVI[网页取证服务]
    WXJ[公众号采集 / 镜像]
  end
  DB[(SQLite WAL)]
  WEB[React Dashboard]
  DH --> COL
  CS --> COL
  WX --> WXJ
  COL --> CLS
  CLS --> DB
  WXJ --> DB
  EVI --> DB
  AUTH --> DB
  WEB <--> API
```

## 模块

- `config.ts`：加载 `.env`（`process.loadEnvFile`），生成运行配置。
- `db/schema.ts` / `db/migrations.ts`：SQLite schema 与幂等迁移。
- `db/repo.ts`：公开域 SQL（sources / runs / snapshots / hot_items / hits / mirrors / watchlists）。
- `services/collector.ts`：并发采集、单源故障隔离、自定义搜索源、微信公众号采集与去重入库。
- `services/classifier.ts`：规则分级：强标识 → core；主体词 + 上下文 → related；仅 Actor + 上下文 → actor；排除词一票否决。
- `services/custom-sources.ts`：Google News / Bing / B站 / CSDN / GitHub / RSS / 勒索情报等自定义源查询。
- `services/wechat.ts`：搜狗微信搜索、公众号文章抓取与本地镜像。
- `services/evidence.ts`：公开网页取证（HTML / 文本 / 截图 / IP 归属 / 暴露时长）。
- `services/scheduler.ts`：node-cron 定时采集与互斥。
- `services/auth.ts`：SSO 会话、API Token、全局鉴权 Hook 与角色权限。
- `routes/*`：REST 路由与 zod 校验；错误统一返回格式。
- `apps/web`：React + Vite 工作台；开发态代理 API，生产由 Fastify 托管静态资源。

## 数据流约定

- 每个公开 item 每轮重新分类，以覆盖监控词变更；仅首次匹配计入 `newHitCount`。
- 单源失败只记录该源 `error`/`empty` 状态，不阻塞其余源与命中写入。
- 运行期状态（`state/`）、数据库与取证（`data/`）、日志（`logs/`）均被 `.gitignore` 忽略，不进入仓库。
- 第三方接口时效性、可用性不作保证；上游或目标站点改版可能导致来源异常。

## 安全约定

- SSO 密码 `scrypt` 加盐哈希；API Token 仅存 SHA-256 摘要；SSO 会话 Cookie 为 `HttpOnly; SameSite=Lax`。
- 所有 `/api/*` 强制鉴权；写操作按角色限制；管理员接口独立限制。
