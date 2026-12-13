# 存储层与多后端适配

OpenWiki 的持久化层只有一个目标：让调度器、HTTP API 与检索代码始终写 `db().prepare(sql).all/get/run` 这样的**同步**调用，而底层数据库可以是本地 SQLite、Cloudflare D1 或 PostgreSQL。为此，存储层被拆成「接口 + 工厂 + 后端实现」三层，定义在 `apps/server/src/storage/`。

## 接口契约

`apps/server/src/storage/adapter.ts` 定义了最小抽象：

- `DbAdapter`：`kind`（`"sqlite" | "d1" | "postgres"`）、`prepare(sql)`、`exec(sql)`、`close()`，以及布尔量 `sqliteDialect`，用于标记后端是否原生支持 SQLite 特有语法（`json_extract`、`datetime('now')`、FTS5）。
- `Statement`：`all` / `get` / `run` 三个同步方法，形状与 `node:sqlite` 保持一致，因此既有调用无需改写。
- `QueryResult`：`changes` 与 `lastInsertRowid`，供需要自增主键的写入方（如 `insertChunk`）读取。

## 工厂与后端选择

`apps/server/src/storage/index.ts` 的 `createAdapter(config)` 依据 `config.dbBackend` 分派，配置项本身来自 `apps/server/src/config.ts` 的环境变量解析（`OPENWIKI_DB_BACKEND`、`OPENWIKI_D1_*`、`OPENWIKI_PG_URL`）：

- 默认分支返回 `SqliteAdapter(config.dbPath)`。
- `d1` 分支校验三个 D1 凭据缺一不可，构造 `D1Adapter` 并以 `config.dbPath + ".mirror"` 作为本地镜像路径，`await adapter.init()` 后才返回。
- `postgres` 分支要求 `pgConnectionString`，同样传入 `".mirror"` 路径与 `MANAGED_TABLES`。

`MANAGED_TABLES` 明确列出需要被镜像的表：`setting`、`repo`、`job`、`job_step`、`wiki_page`、`chunk`、`chunk_embedding`、`model_cache`。

## 三种后端实现

**SQLite（默认）** — `storage/sqlite.ts` 直接包装 `node:sqlite` 的 `DatabaseSync`，构造时执行 `PRAGMA journal_mode = WAL;`，`sqliteDialect = true`。这是功能最完整的路径，FTS5 与 `json_extract` 均可用。

**D1** — `storage/d1.ts` 走 Cloudflare HTTP API（`/accounts/{accountId}/d1/database/{databaseId}/query`），带 Bearer Token 与 30 秒超时；响应按 `success` / `result[0].results` 解析。回写时先 `DELETE` 再分批 `INSERT`，每批 20 行以控制单请求参数规模。

**PostgreSQL** — `storage/postgres.ts` 通过 `npm:pg` 的 `Pool` 连接，`fetchTable` 执行 `SELECT *`，`pushTable` 在显式 `BEGIN/COMMIT` 事务中先清表再以 `$n` 占位符批量插入，异常时 `ROLLBACK` 并释放连接。

后两者都继承 `storage/mirror.ts` 的 `MirrorAdapter`。

## 镜像同步机制

`MirrorAdapter` 是「远端后端仍保持同步接口」的关键：查询永远打在本地 SQLite 镜像上，远端只负责持久化，因此桌面端断网也能继续工作。写入时用正则从 SQL 中提取首個表名加入 `dirty` 集合；`init()` 先 `pull()` 全量拉取受管表，再启动 **5 秒** 定时 `flush()` 回写脏表。`pull()` 与 `flush()` 都按表捕获异常并打印日志，单表失败不会中断其余表。

```mermaid
flowchart TD
    A[createAdapter config] -->|sqlite| B[SqliteAdapter]
    A -->|d1| C[D1Adapter]
    A -->|postgres| D[PostgresAdapter]
    C --> E[MirrorAdapter.init]
    D --> E
    E --> F[pull: 远端 SELECT * 覆盖本地镜像]
    F --> G[启动 5s 定时 flush]
    H[db.prepare.run INSERT/UPDATE/DELETE] --> I[正则提取表名加入 dirty]
    I --> G
    G --> J[SELECT * 本地表]
    J --> K[pushTable: DELETE + 批量 INSERT]
    K -->|成功| L[从 dirty 移除]
    K -->|失败| M[保留脏标记, 下轮重试]
```

## 初始化与迁移

`apps/server/src/db.ts` 的 `initDb(config)` 负责建库：先 `createAdapter`，再执行 `SCHEMA` 中的全部 `CREATE TABLE IF NOT EXISTS`（含 `chunk`、`chunk_embedding`、`chunk_fts`、`model_cache` 等）。由于远端方言无法完整执行 SQLite DDL，实际 DDL 落在本地镜像上。

迁移采用**幂等 ALTER + 吞异常**的轻量策略：依次尝试给 `job` 加 `enhance`、给 `repo` 加 `locked`，以及为 `wiki_page` 添加 `title_en` / `summary_en` / `content_md_en` 三个双语列，列已存在时静默跳过。这保证了新旧数据文件都能直接启动，无需独立迁移脚本。

`chunk_fts` 使用 FTS5 的 contentless 模式并开启 `contentless_delete=1`，否则删除时会报错；`clearChunks` 因此需要逐条删除对应 `rowid`。

## 已知边界

镜像方案的代价是**最终一致**：远端写入有最多 5 秒延迟，进程异常退出时未 flush 的脏表可能丢失，退出前应显式调用 `flush()`。此外 PostgreSQL 的方言差异（如 `datetime('now')`）目前靠「本地执行查询、远端只存数据」规避，而非方言翻译层。