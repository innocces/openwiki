// 测试点：持久化抽象层 —— 默认 SQLite 后端与配置解析。
import { assert } from "@std/assert";
import { loadConfig } from "../src/config.ts";
import { createAdapter } from "../src/storage/index.ts";

Deno.test("e2e: storage — 默认 SQLite 后端与抽象接口", async () => {
  const config = await loadConfig();
  assert(config.dbBackend === "sqlite", "默认后端为 sqlite");

  const dir = await Deno.makeTempDir();
  try {
    const adapter = await createAdapter({ ...config, dbPath: `${dir}/test.db` });
    assert(adapter.kind === "sqlite");
    assert(adapter.sqliteDialect);
    adapter.exec("CREATE TABLE probe (id INTEGER PRIMARY KEY, name TEXT)");
    const r = adapter.prepare("INSERT INTO probe(name) VALUES(?)").run("ok");
    assert(Number(r.lastInsertRowid) === 1);
    const row = adapter.prepare("SELECT name FROM probe WHERE id=?").get(1);
    assert(row?.name === "ok");
    adapter.close();
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
