# Server Core

`apps/server` is a standalone Deno process that owns configuration loading, persistence, job scheduling, the HTTP/SSE surface, and the MCP endpoint. It runs directly via `deno task start`, and `deno task compile` bundles it into a sidecar binary (`dist/openwiki-server`) shipped with the desktop app (see `apps/server/deno.json`). Sources live under `apps/server`; end-to-end tests live in `apps/server/test`.

## Boot entry

The entry point is `apps/server/main.ts`, with a strictly ordered startup: `loadConfig()` reads configuration and creates the data directory → `initDb(config)` creates the schema → `schedulerStart()` starts the scheduler → `Deno.serve` binds the port. Any failure in that chain logs `[boot] 初始化失败` and calls `Deno.exit(1)`. On the `unload` event the process calls `schedulerStop()` and `server.shutdown()`.

```mermaid
flowchart TD
  A["main.ts boot"] --> B["loadConfig()<br/>config.ts"]
  B --> C["initDb(config)<br/>db.ts + storage/"]
  C -->|throws| X["[boot] failed<br/>Deno.exit(1)"]
  C --> D["schedulerStart()<br/>scheduler.ts"]
  D --> E["Deno.serve(handle)<br/>api.ts"]
  E --> F["log listen address + dataDir"]
  F --> G["unload: schedulerStop + shutdown"]
```

## Configuration

Every field in `apps/server/src/config.ts` can be overridden by an environment variable, with defaults tuned for local single-user runs: `OPENWIKI_DATA_DIR` (default `~/.local/share/openwiki`), `OPENWIKI_PORT` (default `0`, i.e. a random free port), `OPENWIKI_HOST` (default `127.0.0.1`), `OPENWIKI_FAKE_LLM=1` for a stub LLM, and `OPENWIKI_MODEL_POLL_MS` (default six hours). The persistence backend is chosen by `OPENWIKI_DB_BACKEND` (`sqlite | d1 | postgres`), with credentials from `OPENWIKI_D1_*` or `OPENWIKI_PG_URL`.

## Persistence

`apps/server/src/db.ts` keeps a module-level singleton pair; `cfg()` and `db()` throw when called before initialization, which enforces the boot order. `createAdapter()` in `apps/server/src/storage/index.ts` picks `SqliteAdapter`, `D1Adapter`, or `PostgresAdapter`; D1 and Postgres keep a local `.mirror` SQLite copy.

`SCHEMA` defines `setting`, `repo`, `job`, `job_step`, `wiki_page`, `chunk`, `chunk_embedding`, `model_cache`, plus a `chunk_fts` FTS5 table with `contentless_delete=1` for full-text search. Schema evolution is a lightweight `CREATE TABLE IF NOT EXISTS` followed by per-column `ALTER TABLE` wrapped in an empty `catch` — that is how `job.enhance`, `repo.locked`, and the bilingual `wiki_page` columns (`title_en`, `summary_en`, `content_md_en`) were added. `touch()` maintains `updated_at`; `ftsSearch()` strips FTS syntax characters from the query, builds quoted `OR` terms, and ranks with `bm25`.

## HTTP API and SSE

`handle(req)` in `apps/server/src/api.ts` is a hand-written router branching on `path` and `method`, with every response wrapped by `json()` / `withCors()`. `OPTIONS` returns 204 because the desktop webview (`tauri://localhost`) must be allowed to call the sidecar cross-origin.

| Group | Routes |
| --- | --- |
| Event stream | `GET /api/events` (SSE, `hello` plus a 15s heartbeat) |
| MCP | `POST /mcp`, `GET /mcp` |
| Meta | `GET /api/info`, `GET /api/setup/status`, `POST /api/setup/install`, `GET /api/models` |
| Repos | `GET/POST /api/repos`, `GET/PATCH/DELETE /api/repos/:id`, `GET /api/repos/:id/export.md`, `GET /api/repos/:id/file` |
| Pages & search | `GET /api/repos/:id/pages/:key`, `GET /api/search`, `POST /api/qa` |
| Jobs | `GET /api/jobs`, `GET /api/jobs/:id`, `POST /api/jobs/:id/retry`, `POST /api/jobs/:id/cancel` |
| Settings & licensing | `POST/DELETE /api/settings/embedding`, `GET /api/licenses` |

Two behaviors are worth calling out. Creating a repo falls back to `recommended_model` from `setting` when no model is supplied, then inserts a `job`, flips the repo to `generating`, publishes `repo:update`, and idempotently calls `schedulerStart()` plus `tick()`. `/api/repos/:id/file` resolves the requested path against the repo root, returns 403 on escape, and caps reads at 200_000 characters. Unmatched routes return 404 with `no route: METHOD path`; exceptions log an `[api]` stack and return 500.

## Event bus

`apps/server/src/events.ts` is a minimal in-process pub/sub. The `ServerEvent` union covers `job:update`, `step:update`, `repo:update`, `page:update`, and `model:update`. `subscribe()` returns an unsubscribe function, and `publish()` iterates listeners inside per-listener `try/catch` so one bad subscriber cannot break the rest. The SSE endpoint simply serializes published events into `data: ...\n\n` frames on a `ReadableStream`.

## Scheduler

`apps/server/src/scheduler.ts` drives the persisted job queue: `queued → running → done`, with side paths into `waiting_quota`, `model_expired`, or `needs_attention` that return to `queued` once resolved.

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> running: tick() picks oldest job
  running --> done: all job_steps done
  running --> waiting_quota: quota exhausted, writes resume_at
  waiting_quota --> queued: timer fires / expired after restart
  running --> model_expired: model unavailable
  running --> needs_attention: human action required
  model_expired --> queued: retry with new model
  needs_attention --> queued: retry
  running --> error: unclassified failure
  queued --> cancelled: cancel
  done --> [*]
```

`start()` begins with `recover()`: leftover `running` steps and jobs fall back to `pending` / `queued`, unexpired `waiting_quota` rows get their timers reattached, and expired ones are requeued. Crash recovery and quota resumption therefore share one checkpoint mechanism — the reason `job` and `job_step` are persisted in full. Then it polls free models immediately, schedules polling at `modelPollIntervalMs`, and calls `tick()`.

`tick()` returns early while `runningJobId` is set, keeping execution strictly serial; `runJob()` handles fallback errors and re-arms `setTimeout(tick, 100)`. `executeJob()` re-reads steps each iteration: when none exist it inserts `ingest` and `structure`, and `page` steps are created dynamically only after structure completes (deepwiki mode). `executeStep()` delegates through `dispatchStep()` to `ingest` (`ingestLocal` / `ingestRemote`), `structure` (`generateStructure`), `page` (`generatePage`), and `index` (`indexRepo`), accumulates LLM `usage` events into token totals, and forwards other events as `step:update` with the text truncated to 200 characters. Successful output is stored (truncated to 100_000 characters); failures go to `handleStepError()`, which resolves to `continue` (transient retry or model switch), `pause` (quota wait), or `abort` (needs human attention).

## i18n and setup

`apps/server/src/i18n.ts` translates only server-owned copy: `pickLang(req)` prefers `x-openwiki-lang`, then parses `Accept-Language`, defaulting to `zh`. `SETUP_STRINGS`, `DISCLAIMERS`, `PRIVACY_NOTICES`, and `COMPONENT_NOTES` are keyed by `zh | en`; runtime messages from the LLM or child processes are not translated.

`apps/server/src/setup.ts` uses `detectTools(lang)` to probe `deno`, `git`, and `opencode` for version and path, returning `ToolStatus[]`. `installTool(tool, useMirror)` picks the official or `ghfast.top` mirror script from `INSTALLERS`, records successes in `installedThisSession`, exposes them via `installedSummary()` so the UI can summarize what was installed, and appends `~/.deno/bin` and `~/.opencode/bin` to `PATH`. Licensing data is aggregated by `apps/server/src/licenses.ts`, and `GET /api/licenses` returns the component list, disclaimers, and model privacy notices in the requested language.