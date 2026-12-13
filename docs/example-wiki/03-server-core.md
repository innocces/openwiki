# 服务端核心

`apps/server` 是一个独立的 Deno 进程，负责配置加载、持久化、任务调度、HTTP/SSE 接口与 MCP 服务。它既可以 `deno task start` 独立运行，也会被 `deno compile` 打成 sidecar 二进制随桌面应用分发（`apps/server/deno.json` 的 `compile` 任务输出到 `dist/openwiki-server`）。源码位于 `apps/server`，E2E 测试位于 `apps/server/test`。

## 启动入口

入口是 `apps/server/main.ts`，顺序非常固定：`loadConfig()` 读取配置并创建数据目录 → `initDb(config)` 建库建表 → `schedulerStart()` 启动调度器 → `Deno.serve` 监听端口。任一初始化步骤抛错都会打印 `[boot] 初始化失败` 并 `Deno.exit(1)`；进程收到 `unload` 事件时调用 `schedulerStop()` 与 `server.shutdown()` 收尾。

```mermaid
flowchart TD
  A["main.ts 启动"] --> B["loadConfig()<br/>config.ts"]
  B --> C["initDb(config)<br/>db.ts + storage/"]
  C -->|抛错| X["[boot] 初始化失败<br/>Deno.exit(1)"]
  C --> D["schedulerStart()<br/>scheduler.ts"]
  D --> E["Deno.serve(handle)<br/>api.ts"]
  E --> F["打印监听地址与 dataDir"]
  F --> G["unload: schedulerStop + shutdown"]
```

## 配置加载

`apps/server/src/config.ts` 中所有配置项都由环境变量覆盖，缺省值面向本地单机使用：`OPENWIKI_DATA_DIR`（默认 `~/.local/share/openwiki`）、`OPENWIKI_PORT`（默认 `0`，即随机可用端口）、`OPENWIKI_HOST`（默认 `127.0.0.1`）、`OPENWIKI_FAKE_LLM=1`（测试用假 LLM）、`OPENWIKI_MODEL_POLL_MS`（默认 6 小时）。持久化后端由 `OPENWIKI_DB_BACKEND` 选择 `sqlite | d1 | postgres`，对应凭据分别是 `OPENWIKI_D1_*` 与 `OPENWIKI_PG_URL`。

## 持久层

`apps/server/src/db.ts` 用模块级单例持有配置与适配器，`cfg()` / `db()` 在未初始化时直接抛错，保证调用顺序。适配器由 `apps/server/src/storage/index.ts` 的 `createAdapter()` 按配置工厂化创建（`SqliteAdapter` / `D1Adapter` / `PostgresAdapter`）；D1 与 Postgres 会在本地留一份 `.mirror` SQLite 镜像。

`SCHEMA` 覆盖 `setting`、`repo`、`job`、`job_step`、`wiki_page`、`chunk`、`chunk_embedding`、`model_cache`，并用 `chunk_fts`（FTS5，`contentless_delete=1`）做全文索引。结构演进采用“先 `CREATE TABLE IF NOT EXISTS`，再逐列 `ALTER TABLE` 并吞掉异常”的轻量迁移：例如 `job.enhance`、`repo.locked`、`wiki_page` 的 `title_en/summary_en/content_md_en` 都是这样补齐的。`touch()` 统一维护 `updated_at`，`ftsSearch()` 会把查询串里的 FTS 语法字符清洗后按短语 OR 检索，并用 `bm25` 排序。

## HTTP API 与 SSE

`apps/server/src/api.ts` 的 `handle(req)` 是一个手写路由表，围绕 `path` 与 `method` 分支，所有响应经 `json()` / `withCors()` 包装；`OPTIONS` 直接返回 204，因为桌面 webview（`tauri://localhost`）跨源访问 sidecar 必须放行 CORS。

主要路由分组：

| 分组 | 路由 |
| --- | --- |
| 事件流 | `GET /api/events`（SSE，含 `hello` 与 15s 心跳） |
| MCP | `POST /mcp`、`GET /mcp` |
| 元信息 | `GET /api/info`、`GET /api/setup/status`、`POST /api/setup/install`、`GET /api/models` |
| 仓库 | `GET/POST /api/repos`、`GET/PATCH/DELETE /api/repos/:id`、`GET /api/repos/:id/export.md`、`GET /api/repos/:id/file` |
| 页面/检索 | `GET /api/repos/:id/pages/:key`、`GET /api/search`、`POST /api/qa` |
| 任务 | `GET /api/jobs`、`GET /api/jobs/:id`、`POST /api/jobs/:id/retry`、`POST /api/jobs/:id/cancel` |
| 设置与合规 | `POST/DELETE /api/settings/embedding`、`GET /api/licenses` |

两个细节值得注意：创建仓库时若没有显式模型，会回退到 `setting` 里的 `recommended_model`，随后插入 `job`、把仓库置为 `generating`、发布 `repo:update`，再幂等地 `schedulerStart()` 并 `tick()`；`/api/repos/:id/file` 会把请求路径 `resolve` 后与仓库根目录比对，越界返回 403，读取上限 200_000 字符。未命中路由统一返回 `no route: METHOD path` 的 404，异常则记录 `[api]` 堆栈并返回 500。

## 事件总线

`apps/server/src/events.ts` 是一个极简的进程内发布订阅：`ServerEvent` 联合类型覆盖 `job:update`、`step:update`、`repo:update`、`page:update`、`model:update`；`subscribe()` 返回取消函数，`publish()` 遍历监听器并逐个 try/catch，单个监听器报错不会影响其他订阅者。SSE 端点就是把 `publish` 的事件序列化成 `data: ...\n\n` 写进 `ReadableStream`。

## 调度器

`apps/server/src/scheduler.ts` 是持久化任务队列的执行者，状态机为 `queued → running → done`，并可在额度耗尽或模型失效时旁路到 `waiting_quota` / `model_expired` / `needs_attention`，由用户处理后回到 `queued`。

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> running: tick() 取最早任务
  running --> done: 所有 job_step 完成
  running --> waiting_quota: 额度耗尽，写 resume_at
  waiting_quota --> queued: 定时器到期 / 重启时已过期
  running --> model_expired: 模型不可用
  running --> needs_attention: 需人工介入
  model_expired --> queued: retry 换模型
  needs_attention --> queued: retry
  running --> error: 未分类异常兜底
  queued --> cancelled: cancel
  done --> [*]
```

`start()` 先 `recover()`：把遗留的 `running` 步骤与任务退回 `pending` / `queued`，为未到期的 `waiting_quota` 重新挂定时器，已到期的直接重新排队——崩溃恢复与额度续跑共用同一套 checkpoint，这正是 `job` / `job_step` 全量落库的原因。随后立即巡检一次免费模型并按 `modelPollIntervalMs` 周期巡检，最后 `tick()`。

`tick()` 在 `runningJobId` 非空时直接返回，保证单任务串行；`runJob()` 负责兜底异常与收尾后 `setTimeout(tick, 100)`。`executeJob()` 每轮重新查询步骤：首次为空时插入 `ingest` 与 `structure` 两步，`structure` 完成后才动态创建 `page` 步骤（deepwiki 模式）。`executeStep()` 通过 `dispatchStep()` 分派 `ingest`（`ingestLocal` / `ingestRemote`）、`structure`（`generateStructure`）、`page`（`generatePage`）、`index`（`indexRepo`），把 LLM 的 `usage` 事件累加为 token 统计，其余事件截断到 200 字符后经 `step:update` 推送。步骤成功写入 `output`（截断 100_000 字符）并更新进度；失败交给 `handleStepError()` 判定 `continue`（瞬时重试或换模型）、`pause`（额度等待）、`abort`（需人工介入）。

## 国际化与引导安装

`apps/server/src/i18n.ts` 只翻译服务端自有文案：`pickLang(req)` 优先读 `x-openwiki-lang`，其次解析 `Accept-Language`，默认 `zh`。`SETUP_STRINGS`、`DISCLAIMERS`、`PRIVACY_NOTICES`、`COMPONENT_NOTES` 按 `zh | en` 组织，运行时动态消息（LLM 或进程错误）不做翻译。

`apps/server/src/setup.ts` 用 `detectTools(lang)` 探测 `deno` / `git` / `opencode` 的版本与路径，返回 `ToolStatus[]`；`installTool(tool, useMirror)` 从 `INSTALLERS` 里选官方或 `ghfast.top` 镜像脚本执行，成功后把结果记入 `installedThisSession`，由 `installedSummary()` 供 UI 汇总“本次安装了什么”，并在装完后把 `~/.deno/bin`、`~/.opencode/bin` 追加进 `PATH`。合规信息由 `apps/server/src/licenses.ts` 聚合，`GET /api/licenses` 按语言返回组件清单、免责声明与模型隐私提示。