<div align="center">

# 舆镜 · OpinionLens

**通用舆情监测平台 · 多源热榜聚合 · 监控词规则命中 · 网页取证**

[![Node.js](https://img.shields.io/badge/Node.js-24-339933?logo=node.js&logoColor=white)](#)
[![Fastify](https://img.shields.io/badge/Fastify-5-000000?logo=fastify&logoColor=white)](#)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=0b1220)](#)
[![SQLite](https://img.shields.io/badge/SQLite-node%3Asqlite-003B57?logo=sqlite&logoColor=white)](#)
[![SSO](https://img.shields.io/badge/Auth-SSO%20%2B%20API%20Token-4F46E5)](#)
[![Deploy](https://img.shields.io/badge/Deploy-Self--hosted-0EA5E9)](#)

偏被动式的全网舆情监测工作台：聚合热榜与搜索源、企业监控词分级命中、告警、网页取证与微信公众号采集

</div>

---

## 目录

- [项目简介](#项目简介)
- [核心特性](#核心特性)
- [系统架构](#系统架构)
- [功能地图](#功能地图)
- [SSO 权限管理](#sso-权限管理)
- [监控词规则](#监控词规则)
- [取证与告警](#取证与告警)
- [快速开始](#快速开始)
- [配置说明](#配置说明)
- [目录结构](#目录结构)
- [接口时效性声明](#接口时效性声明)
- [使用边界](#使用边界)

---

## 项目简介

**舆镜 OpinionLens** 是一个私有化部署的通用舆情监测平台。它聚合 64 个官方热榜源、自定义搜索/情报源与微信公众号内容，以可配置的监控词规则进行分级匹配，提供命中线索、告警、网页镜像取证和采集健康监控能力。

项目特点：

- **通用规则**：主体词 / 上下文 / 强标识 / Actor / 排除词 / 主体分组，不绑定单一监控目标；默认不预置任何监控词。
- **多源聚合**：官方热榜、搜索接口、安全资讯 RSS、勒索情报站点与微信公众号统一入库、去重与分类。
- **可追溯取证**：命中网页的整页 HTML、正文文本、整页截图、发布时间、服务器 IP 归属与暴露时长。
- **权限隔离**：本地 SSO 登录 + API Token，管理员 / 运维 / 只读三级权限，全部 `/api/*` 强制鉴权。
- **运行期数据不入库**：`.env`、`state/`、`data/`、`logs/` 均被 `.gitignore` 忽略；仓库不包含 Cookie、Token、API Key、数据库或取证文件。

## 核心特性

| 模块 | 能力 |
| --- | --- |
| 多源聚合 | 64 个官方热榜源（daily-hot-api）+ 自定义搜索/情报源（Google News、Bing、B站、CSDN、GitHub、RSS、勒索情报等）+ 微信公众号人工/轮询采集 |
| 监控词规则 | 主体词 / 上下文 / 强标识 / Actor 标记 / 排除词 / 主体分组；命中分级 `core` / `actor` / `related` / `noise` |
| 命中与告警 | 命中即告警、未读角标、已读标记、核心命中 Webhook、全局关键词搜索 |
| 网页取证 | 抓取 HTML / 纯文本 / 整页截图，识别发布时间、服务器 IP 与归属、计算暴露时长与 SHA-256 |
| 微信公众号 | 搜狗微信搜索、人工验证窗口、Cookie 复用、文章镜像与正文入库；支持外部搜索 API 配置 |
| 数据源健康 | 每个来源的状态、成功率、平均耗时、错误信息与最近采集时间；单源故障自动隔离 |
| 采集记录 | 每轮采集的源数量、成功/异常、条目数、新条目、命中数、错误信息 |
| SSO 权限 | 本地 SSO 账号密码登录、HttpOnly 会话 Cookie、API Token 颁发/吊销/过期、角色权限控制 |
| 体验细节 | 统一自定义下拉组件、自动刷新与实时状态、全局搜索跳转、未读告警 Toast、响应式白色主题界面 |

## 系统架构

```mermaid
flowchart LR
  subgraph EXT["外部数据源"]
    DH["daily-hot-api :6689<br/>64 个官方热榜源"]
    CS["自定义搜索 / 情报源<br/>Google · Bing · B站 · CSDN · GitHub · RSS"]
    WX["微信公众号 / 搜狗微信"]
  end

  subgraph API["Fastify API :8787"]
    AUTH["SSO / API Token<br/>角色权限"]
    COL["采集调度器<br/>Collector"]
    CLS["监控词分类器<br/>classifier"]
    EVI["网页取证服务"]
    WXJ["公众号采集 / 镜像"]
  end

  subgraph UI["Web 工作台（React + Vite）"]
    PAGES["总览 · 命中线索 · 告警 · 取证 · 数据源 · 采集记录 · 监控词 · 管理员设置"]
  end

  DH --> COL
  CS --> COL
  WX --> WXJ
  COL --> CLS
  CLS --> DB[(SQLite · node:sqlite WAL)]
  WXJ --> DB
  EVI --> DB
  AUTH --> DB
  UI <-->|"/api/* · Cookie / Bearer"| API
```

## 功能地图

| 页面 | 说明 |
| --- | --- |
| 总览 | 实时监控态势、来源在线率、采集趋势、命中分级、最近命中与数据源健康 |
| 命中线索 | 按等级 / 来源 / 监控词 / 关键词筛选命中线索，支持分页与全局搜索跳转 |
| 告警 | 未读告警列表、标记已读、全部标已读、新命中角标 |
| 取证 | 命中项网页镜像、整页截图、正文文本、服务器 IP 归属、发布时间与暴露时长 |
| 数据源 | 64 热榜源 + 自定义源状态、成功率、平均耗时；手动手动采集与筛选 |
| 采集记录 | 每轮采集详情与各源明细，失败源错误可追溯 |
| 监控词 | 新建 / 编辑 / 删除监控词，设置主体词、上下文、强标识、Actor、排除词、主体分组 |
| 管理员设置 | 颁发 / 吊销 API Token（角色、有效期），查看 SSO 登录会话身份 |

## SSO 权限管理

- **本地 SSO 登录**：管理员账号由 `SSO_ADMIN_USER` / `SSO_ADMIN_PASSWORD` 初始化；密码使用 `scrypt` 加盐哈希存储；登录后签发 `HttpOnly; SameSite=Lax` 会话 Cookie `ol_session`（默认 7 天有效）。
- **API Token**：`ol_…` 明文仅颁发时显示一次，服务端仅保存 SHA-256 摘要与前缀；支持设置权限范围（admin / operator / viewer）与有效天数，可随时吊销；Token 可登录控制台或直接用于 API 调用。
- **全局鉴权**：所有 `/api/*`（除 `/api/auth/*` 登录接口）强制校验会话 Cookie 或 Bearer / `X-API-Key` / `?token=`；管理员接口 `/api/admin/*` 仅 `admin` 可访问；`viewer` 为只读角色。

| 能力 | admin | operator | viewer |
| --- | :---: | :---: | :---: |
| 查看各面板数据 | ✅ | ✅ | ✅ |
| 采集 / 监控词 / 取证等写操作 | ✅ | ✅ | — |
| 管理员设置与 API Token 管理 | ✅ | — | — |

## 监控词规则

| 命中条件 | tier |
| --- | --- |
| 命中 `strongMarkers` 任一（强标识：专有文件名 / 哈希 / 唯一 URL） | `core` |
| 命中 `includeAny`（主体词）且命中 `contextAny`（上下文词） | `related` |
| 未命中主体词，但命中 `actorMarkers` + `contextAny` | `actor` |
| 命中 `excludeAny` | 直接 `noise`（否决） |

- 每轮采集会对全部条目重新计算命中，新增或修改监控词后在下一轮自动生效；也支持手动「历史检索」回溯库内已有条目。
- `hits` 以 `(item_id, watchlist_id)` 唯一；`first_seen` 记录首次命中，`last_seen` 记录最近命中。
- 示例：主体词 `某品牌, 英文名`；上下文 `数据泄露, 泄露, leak, 投诉, 召回`；强标识 `专有文件名, infohash, rentry 路径`；Actor `某组织别名`。

## 取证与告警

- **网页取证**：抓取命中网页 HTML、正文文本、整页截图；解析发布时间与服务器 IP 归属（国家/城市/ISP），计算暴露时长与 SHA-256；证据保存在 `data/mirrors/evidence/`，通过受鉴权接口读取。
- **告警**：命中即产生告警（未读计数、标记已读）；新 `core` 命中可 POST 到 `ALERT_WEBHOOK_URL`。
- **微信公众号**：支持搜狗微信搜索 + 人工验证窗口 + 结果入库；命中后抓取 `mp.weixin.qq.com` 文章页并生成镜像与元数据；也支持配置 `WECHAT_SEARCH_API` 接入外部搜索接口。

## 快速开始

### 环境要求

- Node.js ≥ 22（推荐 24）、pnpm
- 上游热榜服务 `daily-hot-api`（默认端口 `6689`，需 MongoDB + Redis 与本地代理）
- Python 3.10+ 与 Playwright（网页取证、微信人工采集脚本使用本机 Edge / Chromium）

### 启动

```bash
git clone https://github.com/fovepig/opinion-lens.git
cd opinion-lens

cp .env.example .env
# 编辑 .env：至少设置 SSO_ADMIN_USER / SSO_ADMIN_PASSWORD / UPSTREAM_BASE；不要提交 .env

pnpm install
pnpm --filter @opinion/api build
pnpm --filter @opinion/web build

# 生产可使用 systemd 托管：WorkingDirectory=项目目录，ExecStart=/usr/bin/node apps/api/dist/main.js
node apps/api/dist/main.js
```

访问 `http://<host>:8787` 并使用 SSO 管理员登录。

- 首次启动自动创建管理员账号；未设置 `SSO_ADMIN_PASSWORD` 时会生成随机密码并输出到启动日志，请及时在 `.env` 中修改并重新登录。
- 上游热榜默认每 10 分钟采集一次：`COLLECT_CRON=*/10 * * * *`；启动后可手动点击采集或 `POST /api/collect/run`。
- 微信公众号采集依赖搜狗页面与验证码策略，可配置 `WECHAT_SEARCH_API` 或使用人工采集入口。

## 配置说明

完整变量见 [`.env.example`](.env.example)。主要配置：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `PORT` / `HOST` | `8787` / `127.0.0.1` | 平台监听地址 |
| `UPSTREAM_BASE` | `http://127.0.0.1:6689` | daily-hot-api 上游地址 |
| `DB_PATH` | `./data/platform.db` | SQLite 数据库路径 |
| `COLLECT_CRON` | `*/10 * * * *` | 公开源采集周期 |
| `COLLECT_CONCURRENCY` / `COLLECT_LIMIT` | `5` / `50` | 采集并发与每源条数上限 |
| `ENABLED_SOURCES` / `DISABLED_SOURCES` | 空 | 逗号分隔的数据源启停 |
| `SSO_ADMIN_USER` / `SSO_ADMIN_PASSWORD` | `admin` / — | 初始管理员账号（请在 `.env` 覆盖密码） |
| `SSO_SESSION_DAYS` | `7` | SSO 会话有效天数 |
| `ALERT_WEBHOOK_URL` | 空 | 新 `core` 命中推送地址 |
| `WECHAT_SEARCH_API` / `WECHAT_API_KEY` | 空 | 可选外部微信公众号搜索接口 |
| `WECHAT_COLLECT` | `true` | 是否启用公众号采集 |
| `WECHAT_MANUAL_QUERIES` / `WECHAT_MANUAL_SINCE` / `WECHAT_MANUAL_UNTIL` | 空 | 人工采集查询词与日期区间 |
| `CUSTOM_MAX_QUERIES` | `4` | 自定义搜索源每次查询词上限 |

## 目录结构

```text
opinion-lens/
├─ apps/
│  ├─ api/                 # Fastify + node:sqlite 后端
│  │  ├─ src/db/           # schema / migrations / repo
│  │  ├─ src/routes/       # auth / admin / sources / collect / runs / items / hits / alerts / evidence / watchlists / ...
│  │  ├─ src/services/     # collector / classifier / custom-sources / evidence / wechat / scheduler
│  │  └─ test/             # vitest 单元与集成测试
│  └─ web/                 # React + Vite 工作台
│     └─ src/pages/        # Overview / Hits / Alerts / Evidence / Sources / Runs / Watchlists / Admin / Login
├─ packages/shared/        # 共享类型与常量
├─ scripts/                # 取证抓取、微信人工采集、代理/上游与备份脚本
├─ docs/                   # 架构说明、API 概览与历史界面截图
├─ ops/                    # systemd 服务示例
├─ .env.example
└─ README.md
```

## 接口时效性声明

> **重要：本项目不保证任何第三方接口的时效性、可用性、完整性或长期兼容性。**

- 热榜上游（`daily-hot-api`）、Google News、Bing、B站、CSDN、GitHub、微信公众号/搜狗、勒索情报站点等，均可能因**改版、限流、风控、验证码、登录失效、地区限制或下线**而失效或延迟。
- 上游数据的更新时间、排序与字段由第三方决定，本平台仅按采集时刻尽力解析，**不对数据实时性、准确性作任何保证**。
- 网页取证受目标站点反爬、验证码、DNS 与网络出口影响，可能失败或不完整；请以原始页面与人工核验为准。
- 使用前请自行确认目标平台的使用条款与适用法律，仅在你拥有合法授权的范围内采集、分析。

## 使用边界

- 本平台面向**授权的**品牌舆情、威胁情报与安全研究场景；请勿用于侵犯隐私、绕过访问控制、恶意攻击、凭证窃取或骚扰。
- 不提供验证码/滑块/2FA 绕过、批量注册、平台风控规避或付费内容抓取。
- 第三方接口/数据源的可用性与合规性由使用者自行评估和承担。

---

<div align="center">
<sub>舆镜 · OpinionLens — 通用舆情监测平台</sub>
</div>
