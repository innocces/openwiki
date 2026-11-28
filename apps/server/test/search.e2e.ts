// 测试点：本地检索（FTS5，无 LLM）。
import { assert } from "@std/assert";
import { startServer, createLocalRepo, getJob, getJobId, waitFor } from "./helpers.ts";

const FIXTURE = new URL("./fixtures/sample-repo", import.meta.url).pathname;

Deno.test("e2e: search — index 步骤后 FTS 可检索", async () => {
  const server = await startServer();
  try {
    const repoId = await createLocalRepo(server.baseUrl, FIXTURE, { name: "search-test" });
    const jobId = await getJobId(server.baseUrl, repoId);
    await waitFor(async () => (await getJob(server.baseUrl, jobId)).status === "done", 60_000);

    const r = await fetch(`${server.baseUrl}/api/search?repoId=${repoId}&q=hello`);
    assert(r.ok);
    const d = await r.json() as { hits: { path: string; content: string }[] };
    assert(d.hits.length > 0, "命中结果");
    assert(d.hits.some((h) => h.path.includes("greet.ts")), "命中 greet.ts");

    // 未收录词返回空而非报错
    const r2 = await fetch(`${server.baseUrl}/api/search?repoId=${repoId}&q=nonexistentterm`);
    const d2 = await r2.json() as { hits: unknown[] };
    assert(r2.ok && d2.hits.length === 0, "无结果时返回空数组");
  } finally {
    await server.dispose();
  }
});
