// PostgreSQL 后端（npm:pg），通过本地镜像提供同步访问。
import pg from "pg";
import { MirrorAdapter } from "./mirror.ts";

const { Pool } = pg;

export class PostgresAdapter extends MirrorAdapter {
  readonly kind = "postgres" as const;
  private pool: InstanceType<typeof Pool>;

  constructor(localPath: string, tables: string[], connectionString: string) {
    super(localPath, tables);
    this.pool = new Pool({ connectionString });
  }

  protected async fetchTable(table: string): Promise<Record<string, unknown>[]> {
    const r = await this.pool.query(`SELECT * FROM "${table}"`);
    return r.rows as Record<string, unknown>[];
  }

  protected async pushTable(table: string, rows: Record<string, unknown>[]): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`DELETE FROM "${table}"`);
      if (rows.length) {
        const cols = Object.keys(rows[0]);
        const values: unknown[] = [];
        const tuples = rows.map((row) =>
          `(${cols.map((c, i) => { values.push(row[c] ?? null); return `$${values.length}`; }).join(",")})`
        );
        await client.query(
          `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(",")}) VALUES ${tuples.join(",")}`,
          values,
        );
      }
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }
  }

  override close(): void {
    super.close();
    void this.pool.end();
  }
}
