// 测试点：enhance 模式——识别仓库现有 wiki，按升级管线生成（结构含 [升级]/[新增] 页面）。
import { assert } from "@std/assert";
import { startServer, createLocalRepo, getJob, getJobId, waitFor } from "./helpers.ts";

const FIXTURE = new URL("./fixtures/sample-repo", import.meta.url).pathname;

Deno.test("e2e: enhance — 完善现有 wiki 管线全通", async () => {
  const server = await startServer();
  try {
    // 创建时带 enhanceExisting
    const r = await fetch(`${server.baseUrl}/api/repos`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "enhance-test",
        sourceType: "local",
        localPath: FIXTURE,
        model: "opencode/big-pickle",
        alwaysRecommended: true,
        enhanceExisting: true,
      }),
    });
    assert(r.ok, `创建失败: ${r.status}`);
    const { repoId } = await r.json() as { repoId: number };
    const jobId = await getJobId(server.baseUrl, repoId);

    await waitFor(async () => (await getJob(server.baseUrl, jobId)).status === "done", 60_000);

    // 升级结构生效：存在 upgraded-* 页面（fake enhance 输出），repo ready
    const detail = await (await fetch(`${server.baseUrl}/api/repos/${repoId}`)).json() as {
      repo: { status: string };
      pages: { page_key: string; status: string }[];
    };
    assert(detail.repo.status === "ready", "repo ready");
    const keys = detail.pages.map((p) => p.page_key);
    assert(keys.includes("upgraded-overview"), `升级结构生效，实际 keys=${keys.join(",")}`);
    assert(keys.includes("new-mcp-integration"), "补齐新增页面");

    // job.enhance 标记
    const jobRaw = await (await fetch(`${server.baseUrl}/api/jobs/${jobId}`)).json() as { job: { enhance: number } };
    assert(jobRaw.job.enhance === 1, "job.enhance=1");
  } finally {
    await server.dispose();
  }
});
