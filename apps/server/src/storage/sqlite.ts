// 本地 SQLite 后端（node:sqlite），默认方案，保留 FTS5 / json_extract 等能力。
import { DatabaseSync } from "node:sqlite";
import type { DbAdapter, Statement, QueryResult } from "./adapter.ts";

export class SqliteAdapter implements DbAdapter {
  readonly kind = "sqlite" as const;
  readonly sqliteDialect = true;
  readonly filePath: string;
  private conn: DatabaseSync;

  constructor(path: string) {
    this.filePath = path;
    this.conn = new DatabaseSync(path);
    this.conn.exec("PRAGMA journal_mode = WAL;");
  }

  prepare(sql: string): Statement {
    const stmt = this.conn.prepare(sql);
    return {
      all: (...args: unknown[]) => stmt.all(...args as never[]) as Record<string, unknown>[],
      get: (...args: unknown[]) => stmt.get(...args as never[]) as Record<string, unknown> | undefined,
      run: (...args: unknown[]): QueryResult => {
        const r = stmt.run(...args as never[]);
        return { changes: r.changes, lastInsertRowid: r.lastInsertRowid };
      },
    };
  }

  exec(sql: string): void { this.conn.exec(sql); }
  close(): void { this.conn.close(); }
}
