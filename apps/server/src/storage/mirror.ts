// 远端后端通用镜像：本地 SQLite 提供同步查询，远端（D1/Postgres）异步同步。
// 这样现有同步调用 db().prepare(...) 无需改动，并保留离线工作能力。
import { DatabaseSync } from "node:sqlite";
import type { DbAdapter, Statement, QueryResult } from "./adapter.ts";

export abstract class MirrorAdapter implements DbAdapter {
  abstract readonly kind: "d1" | "postgres";
  readonly sqliteDialect = true;
  readonly filePath: string;
  protected local: DatabaseSync;
  protected dirty = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(localPath: string, protected readonly tables: string[]) {
    this.filePath = localPath;
    this.local = new DatabaseSync(localPath);
    this.local.exec("PRAGMA journal_mode = WAL;");
  }

  /** 启动时调用：从远端拉取数据到本地镜像，并开启定期回写 */
  async init(): Promise<void> {
    await this.pull();
    this.timer = setInterval(() => void this.flush(), 5000);
  }

  prepare(sql: string): Statement {
    const stmt = this.local.prepare(sql);
    const self = this;
    return {
      all: (...args: unknown[]) => stmt.all(...args as never[]) as Record<string, unknown>[],
      get: (...args: unknown[]) => stmt.get(...args as never[]) as Record<string, unknown> | undefined,
      run: (...args: unknown[]): QueryResult => {
        const r = stmt.run(...args as never[]);
        const m = /\b(?:INSERT|UPDATE|DELETE|REPLACE)\s+(?:INTO\s+)?["`]?([\w]+)/i.exec(sql);
        if (m) self.dirty.add(m[1].toLowerCase());
        return { changes: r.changes, lastInsertRowid: r.lastInsertRowid };
      },
    };
  }

  exec(sql: string): void { this.local.exec(sql); }
  close(): void { if (this.timer) clearInterval(this.timer); this.local.close(); }

  /** 立即回写脏表（退出前可调用） */
  async flush(): Promise<void> {
    for (const table of Array.from(this.dirty)) {
      const rows = this.local.prepare(`SELECT * FROM "${table}"`).all() as Record<string, unknown>[];
      try {
        await this.pushTable(table, rows);
        this.dirty.delete(table);
      } catch (e) {
        console.error(`[storage] 同步 ${table} 失败`, (e as Error).message);
      }
    }
  }

  protected async pull(): Promise<void> {
    for (const table of this.tables) {
      try {
        const rows = await this.fetchTable(table);
        this.local.exec(`DELETE FROM "${table}"`);
        if (!rows.length) continue;
        const cols = Object.keys(rows[0]);
        const sql = `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(",")}) VALUES (${cols.map(() => "?").join(",")})`;
        const ins = this.local.prepare(sql);
        for (const row of rows) ins.run(...cols.map((c) => row[c] ?? null) as never[]);
      } catch (e) {
        console.error(`[storage] 拉取 ${table} 失败`, (e as Error).message);
      }
    }
  }

  protected abstract fetchTable(table: string): Promise<Record<string, unknown>[]>;
  protected abstract pushTable(table: string, rows: Record<string, unknown>[]): Promise<void>;
}
