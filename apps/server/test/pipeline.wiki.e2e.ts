// 测试点：完整 wiki 生成管线（structure → 分页 → index），fake LLM 模式。
import { assert } from "@std/assert";
import { startServer, createLocalRepo, getJob, getJobId, waitFor } from "./helpers.ts";

const FIXTURE = new URL("./fixtures/sample-repo", import.meta.url).pathname;

Deno.test("e2e: pipeline.wiki — 全链路生成 4 页 wiki 并建索引", async () => {
  const server = await startServer();
  try {
    const repoId = await createLocalRepo(server.baseUrl, FIXTURE, { name: "pipeline-wiki" });
    const jobId = await getJobId(server.baseUrl, repoId);

    await waitFor(async () => (await getJob(server.baseUrl, jobId)).status === "done", 60_000);
    const snap = await getJob(server.baseUrl, jobId);
    assert(snap.status === "done", `任务应完成，实际 ${snap.status}: ${snap.error}`);
    assert(snap.progress.pagesDone > 0, "生成了页面");

    // 步骤链完整：ingest → structure → page×N → index
    const kinds = snap.steps.map((s) => s.kind);
    assert(kinds[0] === "ingest" && kinds[1] === "structure" && kinds.at(-1) === "index", "步骤顺序正确");

    // repo ready + 页面可读
    const repo = (await (await fetch(`${server.baseUrl}/api/repos/${repoId}`)).json()) as {
      repo: { status: string };
      pages: { page_key: string; status: string }[];
    };
    assert(repo.repo.status === "ready", "repo ready");
    assert(repo.pages.every((p) => p.status === "done"), "所有页面 done");

    const page = (await (await fetch(`${server.baseUrl}/api/repos/${repoId}/pages/overview`)).json()) as {
      page: { content_md: string };
    };
    assert(page.page.content_md.includes("mermaid"), "页面含 mermaid 图");

    // 回归守护：fake 生成器曾让所有页面正文雷同；每页必须各不相同
    const bodies: string[] = [];
    for (const p of repo.pages) {
      const d = (await (await fetch(`${server.baseUrl}/api/repos/${repoId}/pages/${p.page_key}`)).json()) as {
        page: { content_md: string };
      };
      bodies.push(d.page.content_md);
    }
    assert(
      new Set(bodies).size === bodies.length,
      `各页正文应互不相同：${bodies.length} 页只有 ${new Set(bodies).size} 种`,
    );

    // token 统计：结构生成 + 4 页生成共 5 次 LLM 调用，总量应为正且分项自洽
    const tk = snap.progress.tokens;
    assert(tk && tk.calls >= 5, `应统计 ≥5 次 LLM 调用，实际 ${tk?.calls ?? 0}`);
    assert(tk.total === tk.input + tk.output && tk.total > 0, `token 分项应自洽且为正：${JSON.stringify(tk)}`);
  } finally {
    await server.dispose();
  }
});

Deno.test("e2e: pipeline.pagegen — structure 输出 JSON 可解析并生成页面步骤", async () => {
  const server = await startServer();
  try {
    const repoId = await createLocalRepo(server.baseUrl, FIXTURE, { name: "structure-check" });
    const jobId = await getJobId(server.baseUrl, repoId);
    await waitFor(async () => (await getJob(server.baseUrl, jobId)).progress.done >= 2, 60_000);
    const snap = await getJob(server.baseUrl, jobId);
    const pages = snap.steps.filter((s) => s.kind === "page");
    assert(pages.length >= 3, `structure 后动态创建 ≥3 页面步骤，实际 ${pages.length}`);
  } finally {
    await server.dispose();
  }
});
