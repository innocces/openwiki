// 测试点：知识库管理 —— 锁定 / 解锁 / 删除保护 / 锁定后禁止重新生成。
import { assert } from "@std/assert";
import { startServer, createLocalRepo } from "./helpers.ts";

const FIXTURE = new URL("./fixtures/sample-repo", import.meta.url).pathname;

async function patch(baseUrl: string, id: number, body: unknown) {
  return await fetch(`${baseUrl}/api/repos/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

Deno.test("e2e: repos.manage — 锁定后禁止删除与重试，解锁后可删除", async () => {
  const server = await startServer();
  try {
    const repoId = await createLocalRepo(server.baseUrl, FIXTURE, { name: "manage-me" });
    const detail = await (await fetch(`${server.baseUrl}/api/repos/${repoId}`)).json() as {
      repo: { locked: number };
      jobs: { id: number }[];
    };
    assert(detail.repo.locked === 0, "新建知识库默认未锁定");

    // 锁定
    const lock = await patch(server.baseUrl, repoId, { locked: true });
    assert(lock.ok, `锁定成功：${lock.status}`);
    const locked = await (await fetch(`${server.baseUrl}/api/repos/${repoId}`)).json() as {
      repo: { locked: number };
    };
    assert(locked.repo.locked === 1, "锁定状态已持久化");

    // 锁定时删除被拒绝（409），仓库仍在
    const denied = await fetch(`${server.baseUrl}/api/repos/${repoId}`, { method: "DELETE" });
    assert(denied.status === 409, `锁定后删除应 409，实际 ${denied.status}`);
    const still = await fetch(`${server.baseUrl}/api/repos/${repoId}`);
    assert(still.ok, "锁定后仓库不应被删除");

    // 锁定时禁止重新生成
    const jobId = detail.jobs[0]?.id;
    if (jobId) {
      const retry = await fetch(`${server.baseUrl}/api/jobs/${jobId}/retry`, { method: "POST" });
      assert(retry.status === 409, `锁定后重试应 409，实际 ${retry.status}`);
    }

    // 解锁后可删除
    const unlock = await patch(server.baseUrl, repoId, { locked: false });
    assert(unlock.ok, "解锁成功");
    const del = await fetch(`${server.baseUrl}/api/repos/${repoId}`, { method: "DELETE" });
    assert(del.ok, `解锁后删除成功：${del.status}`);
    const gone = await fetch(`${server.baseUrl}/api/repos/${repoId}`);
    assert(gone.status === 404, "删除后仓库不存在");
  } finally {
    await server.dispose();
  }
});
