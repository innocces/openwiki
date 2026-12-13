// Cloudflare D1 后端（HTTP API），通过本地镜像提供同步访问。
import { MirrorAdapter } from "./mirror.ts";

export class D1Adapter extends MirrorAdapter {
  readonly kind = "d1" as const;

  constructor(
    localPath: string,
    tables: string[],
    private readonly accountId: string,
    private readonly databaseId: string,
    private readonly token: string,
  ) {
    super(localPath, tables);
  }

  private endpoint(): string {
    return `https://api.cloudflare.com/client/v4/accounts/${this.accountId}/d1/database/${this.databaseId}/query`;
  }

  private async query(sql: string, params: unknown[] = []): Promise<Record<string, unknown>[]> {
    const res = await fetch(this.endpoint(), {
      method: "POST",
      headers: { "authorization": `Bearer ${this.token}`, "content-type": "application/json" },
      body: JSON.stringify({ sql, params }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`D1 query ${res.status}: ${await res.text()}`);
    const d = await res.json() as { success: boolean; result?: { results?: Record<string, unknown>[] }[]; errors?: { message: string }[] };
    if (!d.success) throw new Error(`D1 error: ${d.errors?.map((e) => e.message).join("; ") ?? "unknown"}`);
    return d.result?.[0]?.results ?? [];
  }

  protected async fetchTable(table: string): Promise<Record<string, unknown>[]> {
    return this.query(`SELECT * FROM "${table}"`);
  }

  protected async pushTable(table: string, rows: Record<string, unknown>[]): Promise<void> {
    await this.query(`DELETE FROM "${table}"`);
    if (!rows.length) return;
    const cols = Object.keys(rows[0]);
    // 分批，避免单次请求参数过多
    const batch = 20;
    for (let i = 0; i < rows.length; i += batch) {
      const chunk = rows.slice(i, i + batch);
      const values: unknown[] = [];
      const tuples = chunk.map((row) => `(${cols.map((c) => { values.push(row[c] ?? null); return "?"; }).join(",")})`);
      await this.query(
        `INSERT INTO "${table}" (${cols.map((c) => `"${c}"`).join(",")}) VALUES ${tuples.join(",")}`,
        values,
      );
    }
  }
}
