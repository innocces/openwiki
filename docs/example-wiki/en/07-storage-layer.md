# Storage Layer and Multi-Backend Adaptation

OpenWiki's persistence layer has a single goal: keep scheduler, HTTP API, and retrieval code writing **synchronous** calls such as `db().prepare(sql).all/get/run`, while the underlying database may be local SQLite, Cloudflare D1, or PostgreSQL. To achieve this, the layer is split into interface, factory, and backend implementations under `apps/server/src/storage/`.

## Interface contract

`apps/server/src/storage/adapter.ts` defines the minimal abstraction:

- `DbAdapter`: `kind` (`"sqlite" | "d1" | "postgres"`), `prepare(sql)`, `exec(sql)`, `close()`, and the boolean `sqliteDialect`, which marks whether a backend natively supports SQLite-specific syntax (`json_extract`, `datetime('now')`, FTS5).
- `Statement`: synchronous `all` / `get` / `run`, matching the shape of `node:sqlite`, so existing call sites need no changes.
- `QueryResult`: `changes` and `lastInsertRowid`, used by writers that need generated keys (for example `insertChunk`).

## Factory and backend selection

`createAdapter(config)` in `apps/server/src/storage/index.ts` dispatches on `config.dbBackend`, which comes from environment parsing in `apps/server/src/config.ts` (`OPENWIKI_DB_BACKEND`, `OPENWIKI_D1_*`, `OPENWIKI_PG_URL`):

- The default branch returns `SqliteAdapter(config.dbPath)`.
- The `d1` branch requires all three D1 credentials, builds a `D1Adapter` with `config.dbPath + ".mirror"` as the local mirror path, and returns only after `await adapter.init()`.
- The `postgres` branch requires `pgConnectionString` and passes the same `".mirror"` path plus `MANAGED_TABLES`.

`MANAGED_TABLES` lists the tables that get mirrored: `setting`, `repo`, `job`, `job_step`, `wiki_page`, `chunk`, `chunk_embedding`, `model_cache`.

## The three backends

**SQLite (default)** — `storage/sqlite.ts` wraps `DatabaseSync` from `node:sqlite`, runs `PRAGMA journal_mode = WAL;` in the constructor, and sets `sqliteDialect = true`. It is the most capable path, with FTS5 and `json_extract` available.

**D1** — `storage/d1.ts` talks to the Cloudflare HTTP API (`/accounts/{accountId}/d1/database/{databaseId}/query`) with a Bearer token and a 30-second timeout, parsing `success` and `result[0].results`. Writes `DELETE` first, then `INSERT` in batches of 20 rows to bound request size.

**PostgreSQL** — `storage/postgres.ts` uses a `pg` `Pool`; `fetchTable` runs `SELECT *`, and `pushTable` clears the table and bulk-inserts with `$n` placeholders inside an explicit `BEGIN/COMMIT`, rolling back on error and releasing the client.

Both remote backends extend `MirrorAdapter` from `storage/mirror.ts`.

## Mirror synchronization

`MirrorAdapter` is what lets remote backends keep a synchronous interface: queries always hit the local SQLite mirror, and the remote only provides durability, so the desktop app keeps working offline. On writes, a regex extracts the leading table name from the SQL and adds it to the `dirty` set. `init()` first calls `pull()` to fetch every managed table, then starts a **5-second** timer that calls `flush()` to push dirty tables back. Both `pull()` and `flush()` catch errors per table and log them, so one failing table does not block the rest.

```mermaid
flowchart TD
    A[createAdapter config] -->|sqlite| B[SqliteAdapter]
    A -->|d1| C[D1Adapter]
    A -->|postgres| D[PostgresAdapter]
    C --> E[MirrorAdapter.init]
    D --> E
    E --> F[pull: remote SELECT * overwrites local mirror]
    F --> G[start 5s flush timer]
    H[db.prepare.run INSERT/UPDATE/DELETE] --> I[regex extracts table name into dirty]
    I --> G
    G --> J[SELECT * from local table]
    J --> K[pushTable: DELETE + batch INSERT]
    K -->|success| L[remove from dirty]
    K -->|failure| M[keep dirty, retry next tick]
```

## Initialization and migration

`initDb(config)` in `apps/server/src/db.ts` bootstraps the database: it creates the adapter, then executes every `CREATE TABLE IF NOT EXISTS` in `SCHEMA` (including `chunk`, `chunk_embedding`, `chunk_fts`, `model_cache`). Because remote dialects cannot fully execute SQLite DDL, the DDL actually lands on the local mirror.

Migrations use an **idempotent ALTER plus swallowed error** strategy: it tries to add `enhance` to `job`, `locked` to `repo`, and the bilingual `title_en` / `summary_en` / `content_md_en` columns to `wiki_page`, silently skipping when a column already exists. Old and new data files therefore start without a separate migration script.

`chunk_fts` uses FTS5 in contentless mode with `contentless_delete=1`; without it, deletes fail, which is why `clearChunks` removes rows one `rowid` at a time.

## Known limits

The mirror design gives **eventual consistency**: remote writes lag by up to 5 seconds, and dirty tables not flushed before an abnormal exit can be lost, so `flush()` should be called explicitly on shutdown. PostgreSQL dialect gaps (such as `datetime('now')`) are currently avoided by executing queries locally and storing data remotely, rather than by a dialect translation layer.