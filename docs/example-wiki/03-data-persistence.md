# 数据持久层

> 演示内容：由 OpenWiki 管线自动生成。

## 概述
SQLite 模式与任务 checkpoint 机制。

## 结构示意

```mermaid
flowchart LR
  J[job 写入] --> CK[checkpoint]
  CK --> Q[恢复续跑]
  Q --> D[done]
```

## 核心实现（apps/server/src/db.ts）

```typescript
// SQLite 持久层（node:sqlite，FTS5 全文索引）。
// 设计要点：job/job_step 全量落库 —— 进程崩溃与额度暂停共用同一套 checkpoint，恢复即续跑。
import { DatabaseSync } from "node:sqlite";
import { loadConfig, type Config } from "./config.ts";

let _db: DatabaseSync | null = null;
let _cfg: Config | null = null;

export function cfg(): Config {
  if (!_cfg) throw new Error("config not initialized");
  return _cfg;
}

export function initDb(config: Config): DatabaseSync {
  _cfg = config;
  _db = new DatabaseSync(config.dbPath);
  _db.exec("PRAGMA journal_mode = WAL;");
  _db.exec(SCHEMA);
// …
```

以上为 `apps/server/src/db.ts` 的关键片段，完整实现请参考源文件。

## 本页覆盖的文件

- `apps/server/src/db.ts`（165 行）

## 关键点
1. SQLite 持久化任务、页面与检索索引。
2. checkpoint 记录已完成步骤，续跑不重复消耗额度。
