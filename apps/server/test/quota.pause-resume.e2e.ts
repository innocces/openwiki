// 测试点：额度耗尽 → waiting_quota（resume_at=下一 UTC 午夜）→ 重置 → 续跑完成。
import { assert } from "@std/assert";
import { startServer, createLocalRepo, getJob, getJobId, waitFor } from "./helpers.ts";

const FIXTURE = new URL("./fixtures/sample-repo", import.meta.url).pathname;

Deno.test("e2e: quota.pause-resume — 额度耗尽暂停，重置后续跑到完成", async () => {
  const server = await startServer({ fakeQuotaFail: 1 });
  try {
    const repoId = await createLocalRepo(server.baseUrl, FIXTURE, { name: "quota-test" });
    const jobId = await getJobId(server.baseUrl, repoId);

    // 1) 第一次 structure 调用触发额度错误 → waiting_quota
    await waitFor(async () => (await getJob(server.baseUrl, jobId)).status === "waiting_quota", 30_000);
    const paused = await getJob(server.baseUrl, jobId);
    assert(paused.status === "waiting_quota", "任务进入额度等待");
    assert(paused.steps.some((s) => s.status === "waiting_quota"), "步骤标记 waiting_quota");

    // resume_at 必须是未来时刻且对齐 00:00 UTC
    const resumeAt = new Date(paused.steps.length ? await getResumeAt(server.baseUrl, jobId) : "");
    assert(!isNaN(resumeAt.getTime()), "resume_at 是合法时间");
    assert(resumeAt.getUTCHours() === 0 && resumeAt.getUTCMinutes() === 0, "对齐 UTC 午夜");

    // 2) 模拟额度重置：retry 接口清空 resume_at 重新排队（真实场景由定时器触发，同一路径）
    await fetch(`${server.baseUrl}/api/jobs/${jobId}/retry`, { method: "POST" });

    // 3) 续跑：fake 错误已用完 → 任务完成
    await waitFor(async () => (await getJob(server.baseUrl, jobId)).status === "done", 60_000);
    assert((await getJob(server.baseUrl, jobId)).progress.pagesDone > 0, "续跑生成了页面");
  } finally {
    await server.dispose();
  }
});

async function getResumeAt(baseUrl: string, jobId: number): Promise<string> {
  const r = await fetch(`${baseUrl}/api/jobs/${jobId}`);
  const d = await r.json() as { job: { resume_at: string | null } };
  assert(d.job.resume_at, "resume_at 已设置");
  return d.job.resume_at!;
}
