# API 概览

Base：`http://127.0.0.1:8787`

所有 `/api/*` 接口（除 `/api/auth/*` 登录相关）均需鉴权：

- 浏览器：SSO 登录后自动携带 `ol_session` HttpOnly Cookie
- 脚本：`Authorization: Bearer <ol_… Token>`（也支持 `X-API-Key` 或 `?token=`）

错误统一返回：

```json
{ "error": { "code": "ERROR_CODE", "message": "人类可读说明" } }
```

> 本平台对接的第三方数据源接口可能随时变动或失效，**不保证第三方接口的时效性与长期可用性**。详见根目录 README「接口时效性声明」。

## 权限规则

- `admin`：全部能力，包含管理员设置与 API Token 管理。
- `operator`：采集、监控词、取证等读写能力。
- `viewer`：只读；所有写操作拒绝。
- 全部 `/api/*` 强制鉴权；`/api/admin/*` 仅管理员可访问。

## 主要接口分组

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 平台 / 上游 / 调度状态 |
| POST | `/api/auth/login` | SSO 账号密码或 API Token 登录 |
| GET | `/api/auth/me` | 当前登录身份与角色 |
| GET | `/api/sources` | 数据源列表 |
| POST | `/api/collect/run` | 手动触发采集 |
| GET | `/api/runs` / `/api/runs/:id` | 采集记录与源明细 |
| GET | `/api/items` / `/api/hits` / `/api/alerts` | 条目 / 命中 / 告警查询 |
| GET/POST/PUT/DELETE | `/api/watchlists…` | 监控词管理，`POST /api/watchlists/:id/scan` 历史检索 |
| GET/POST | `/api/evidence…` | 取证列表、批量/单条取证、截图与文件读取 |
| GET/POST/DELETE | `/api/admin/tokens…` | 仅管理员：API Token 颁发、查询、吊销 |

完整路由与字段定义以 `apps/api/src/routes/*.ts` 为准；数据结构类型见 `apps/web/src/api.ts`。

## 返回约定

- Token 明文仅在颁发时返回一次；查询接口只返回前缀、角色、状态与时间。
- Cookie、密码与 Token 摘要不会在任何查询接口中回显。
- 取证文件通过受鉴权接口读取，不直接暴露磁盘路径。
