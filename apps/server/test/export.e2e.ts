// 测试点：整库导出 —— 将所有已完成页面合并为单个 Markdown。
import { assert } from "@std/assert";
import { startServer, createLocalRepo, getJobId, waitFor } from "./helpers.ts";

const FIXTURE = new URL("./fixtures/sample-repo", import.meta.url).pathname;

Deno.test("e2e: export — 导出整库 Markdown 含所有页面", async () => {
  const server = await startServer();
  try {
    const repoId = await createLocalRepo(server.baseUrl, FIXTURE, { name: "export-repo" });
    const jobId = await getJobId(server.baseUrl, repoId);
    await waitFor(async () => {
      const r = await fetch(`${server.baseUrl}/api/jobs/${jobId}`);
      const d = await r.json() as { job: { status: string } };
      return d.job.status === "done";
    }, 60_000);

    const r = await fetch(`${server.baseUrl}/api/repos/${repoId}/export.md`);
    assert(r.ok, `导出应成功：${r.status}`);
    const d = await r.json() as { markdown: string; filename: string };
    assert(d.markdown.includes("# export-repo · Wiki"), "包含标题");
    assert(d.markdown.includes("##"), "包含页面标题");
    assert(d.filename.endsWith(".md"), "文件名正确");

    const missing = await fetch(`${server.baseUrl}/api/repos/99999/export.md`);
    assert(missing.status === 404, "不存在的仓库应 404");
  } finally {
    await server.dispose();
  }
});
