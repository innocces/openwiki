// 测试点：跨知识库问答（repoId=0）——检索命中与回答来源标注所属知识库。
import { assert } from "@std/assert";
import { startServer, createLocalRepo, getJobId, waitFor } from "./helpers.ts";

const FIXTURE = new URL("./fixtures/sample-repo", import.meta.url).pathname;

Deno.test("e2e: ask-all — 全部知识库问答返回带 repoName 的命中与来源", async () => {
  const server = await startServer({ testRecommendedModel: "opencode/big-pickle" });
  try {
    const repoId = await createLocalRepo(server.baseUrl, FIXTURE, { name: "ask-all-repo" });
    const jobId = await getJobId(server.baseUrl, repoId);
    await waitFor(async () => {
      const r = await fetch(`${server.baseUrl}/api/jobs/${jobId}`);
      const d = await r.json() as { job: { status: string } };
      return d.job.status === "done";
    }, 60_000);

    const r = await fetch(`${server.baseUrl}/api/qa/stream`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ repoId: 0, question: "README", lang: "zh" }),
    });
    assert(r.ok, `流式问答应成功：${r.status}`);
    const lines = (await r.text()).trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>);
    const hitsEv = lines.find((e) => e.type === "hits") as { hits: { path: string; repoName?: string }[] } | undefined;
    const answerEv = lines.find((e) => e.type === "answer") as { answer: string; sources: string[] } | undefined;
    assert(hitsEv && hitsEv.hits.length > 0, "应有检索命中");
    assert(hitsEv.hits.every((h) => h.repoName === "ask-all-repo"), "每个命中应标注知识库名");
    assert(answerEv && typeof answerEv.answer === "string", "应有回答");
    assert(answerEv.sources.some((s) => s.startsWith("ask-all-repo/")), "来源应含知识库前缀");
  } finally {
    await server.dispose();
  }
});
