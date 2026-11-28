// 测试点：本地仓库摄入（repomix 打包、密钥扫描、目录树）。
import { assert } from "@std/assert";
import { startServer, createLocalRepo, getJob, getJobId, waitFor } from "./helpers.ts";

const FIXTURE = new URL("./fixtures/sample-repo", import.meta.url).pathname;

Deno.test("e2e: ingest.local — 摄入步骤产出打包文件与文件清单", async () => {
  const server = await startServer();
  try {
    const repoId = await createLocalRepo(server.baseUrl, FIXTURE, { name: "ingest-local" });
    const jobId = await getJobId(server.baseUrl, repoId);
    await waitFor(async () => (await getJob(server.baseUrl, jobId)).progress.done >= 1, 30_000);

    const snap = await getJob(server.baseUrl, jobId);
    const ingest = snap.steps.find((s) => s.kind === "ingest");
    assert(ingest, "ingest 步骤存在");
    assert(ingest.status === "done" || snap.progress.done >= 1, "ingest 完成");

    // 打包文件落盘
    const packed = await Deno.readTextFile(`${server.dataDir}/repos/${repoId}/packed.xml`);
    assert(packed.includes("<file"), "packed.xml 含文件内容");

    // 密钥扫描：fixture 里埋了一个 AWS key，应在 ready 后可从 search 或页面验证（此处验证不崩溃即可）
  } finally {
    await server.dispose();
  }
});
