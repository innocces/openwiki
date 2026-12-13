// 持久化层抽象：让调度器/API/检索只依赖统一接口，后端可切换。
// 现有调用形如 db().prepare(sql).all(...args)/get/run，因此 Statement 保持同样的形状。

export interface QueryResult {
  changes?: number | bigint;
  lastInsertRowid?: number | bigint;
}

export interface Statement {
  all(...args: unknown[]): Record<string, unknown>[];
  get(...args: unknown[]): Record<string, unknown> | undefined;
  run(...args: unknown[]): QueryResult;
}

export interface DbAdapter {
  readonly kind: "sqlite" | "d1" | "postgres";
  /** 可供导出的本地 SQLite 文件（远端后端为镜像文件） */
  readonly filePath: string;
  prepare(sql: string): Statement;
  exec(sql: string): void;
  /** 后端是否原生支持 SQLite 特定语法（json_extract / datetime('now') / FTS5） */
  readonly sqliteDialect: boolean;
  close(): void;
}
