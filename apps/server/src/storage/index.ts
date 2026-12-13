// 持久化工厂：根据配置选择 SQLite / Cloudflare D1 / PostgreSQL。
import type { DbAdapter } from "./adapter.ts";
import { SqliteAdapter } from "./sqlite.ts";
import { D1Adapter } from "./d1.ts";
import { PostgresAdapter } from "./postgres.ts";
import type { Config } from "../config.ts";

export const MANAGED_TABLES = [
  "setting", "repo", "job", "job_step", "wiki_page", "chunk", "chunk_embedding", "model_cache",
];

export async function createAdapter(config: Config): Promise<DbAdapter> {
  switch (config.dbBackend) {
    case "d1": {
      if (!config.d1AccountId || !config.d1DatabaseId || !config.d1Token) {
        throw new Error("D1 后端需要 OPENWIKI_D1_ACCOUNT_ID / DATABASE_ID / TOKEN");
      }
      const adapter = new D1Adapter(
        config.dbPath + ".mirror", MANAGED_TABLES,
        config.d1AccountId, config.d1DatabaseId, config.d1Token,
      );
      await adapter.init();
      return adapter;
    }
    case "postgres": {
      if (!config.pgConnectionString) {
        throw new Error("Postgres 后端需要 OPENWIKI_PG_URL");
      }
      const adapter = new PostgresAdapter(config.dbPath + ".mirror", MANAGED_TABLES, config.pgConnectionString);
      await adapter.init();
      return adapter;
    }
    default:
      return new SqliteAdapter(config.dbPath);
  }
}

export type { DbAdapter } from "./adapter.ts";
