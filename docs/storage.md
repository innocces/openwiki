# 持久化后端 / Storage backends

OpenWiki 通过统一的持久化抽象层访问数据，默认使用本地 SQLite，也可接入 Cloudflare D1 或 PostgreSQL。现有代码通过 `db().prepare(sql).all/get/run` 同步调用，远端后端采用**本地 SQLite 镜像 + 异步双向同步**实现，因此桌面应用仍可离线工作。

## 配置 / Configuration

全部通过环境变量配置（`apps/server` 进程读取）：

| 变量 | 说明 | 默认值 |
|---|---|---|
| `OPENWIKI_DB_BACKEND` | `sqlite` / `d1` / `postgres` | `sqlite` |
| `OPENWIKI_DATA_DIR` | 数据目录（本地镜像也放这里） | `~/.local/share/openwiki` |
| `OPENWIKI_D1_ACCOUNT_ID` | D1 Account ID | — |
| `OPENWIKI_D1_DATABASE_ID` | D1 Database ID | — |
| `OPENWIKI_D1_TOKEN` | Cloudflare API Token（需 D1 编辑权限） | — |
| `OPENWIKI_PG_URL` | PostgreSQL 连接串 | — |

## Cloudflare D1

```bash
export OPENWIKI_DB_BACKEND=d1
export OPENWIKI_D1_ACCOUNT_ID=...
export OPENWIKI_D1_DATABASE_ID=...
export OPENWIKI_D1_TOKEN=...
```

启动时从 D1 拉取全部受管表到本地镜像；写操作标记脏表，每 5 秒回写一次（DELETE + 批量 INSERT）。D1 与 SQLite 方言兼容，FTS5 / `json_extract` 等可直接用。

## PostgreSQL

```bash
export OPENWIKI_DB_BACKEND=postgres
export OPENWIKI_PG_URL=postgres://user:pass@host:5432/openwiki
```

通过 `npm:pg` 连接；同样使用本地镜像 + 事务化批量回写。注意 PG 方言与 SQLite 不完全一致（如 `datetime('now')`），当前以镜像本地执行查询、远端存数据的方式规避。

## 架构

```
apps/server/src/storage/
  adapter.ts    # DbAdapter / Statement 接口
  sqlite.ts     # 本地 SQLite（node:sqlite）
  mirror.ts     # 远端后端通用镜像 + 脏表同步
  d1.ts         # Cloudflare D1 HTTP API
  postgres.ts   # npm:pg
  index.ts      # createAdapter(config) 工厂
```

所有表结构仍由 `apps/server/src/db.ts` 的 `SCHEMA` 定义，迁移逻辑保持一致。
