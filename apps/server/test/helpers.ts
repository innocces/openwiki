// e2e 公共设施：拉起隔离的 server 子进程（随机端口 + 独立数据目录 + fake LLM）。
import { join } from "@std/path";
import { assert } from "@std/assert";

export interface ServerHandle {
  baseUrl: string;
  dataDir: string;
  proc: Deno.ChildProcess;
  dispose: () => Promise<void>;
}

export interface SpawnOptions {
  fakeQuotaFail?: number;
  fakeModelFail?: boolean;
  testRecommendedModel?: string;
  fixtureRepo?: string;
}

const SERVER_ENTRY = join(import.meta.dirname ?? ".", "..", "main.ts");

export async function startServer(opts: SpawnOptions = {}): Promise<ServerHandle> {
  const dataDir = await Deno.makeTempDir({ prefix: "ow-e2e-" });
  const env: Record<string, string> = {
    ...Deno.env.toObject(),
    OPENWIKI_DATA_DIR: dataDir,
    OPENWIKI_FAKE_LLM: "1",
    OPENWIKI_MODEL_POLL_MS: String(24 * 60 * 60 * 1000), // 测试中不让巡检干扰
  };
  if (opts.fakeQuotaFail) env.OPENWIKI_FAKE_QUOTA_FAIL = String(opts.fakeQuotaFail);
  if (opts.fakeModelFail) env.OPENWIKI_FAKE_MODEL_FAIL = "1";
  if (opts.testRecommendedModel) env.OPENWIKI_TEST_RECOMMENDED_MODEL = opts.testRecommendedModel;

  const proc = new Deno.Command(Deno.execPath(), {
    args: ["run", "-A", SERVER_ENTRY],
    env,
    stdout: "piped",
    stderr: "piped",
  }).spawn();

  const baseUrl = await readBaseUrl(proc, dataDir);
  return {
    baseUrl,
    dataDir,
    proc,
    dispose: async () => {
      proc.kill("SIGTERM");
      await proc.status;
      await Deno.remove(dataDir, { recursive: true }).catch(() => {});
    },
  };
}

async function readBaseUrl(proc: Deno.ChildProcess, dataDir: string): Promise<string> {
  // 从 stdout 读 "listening on http://127.0.0.1:<port>"
  const reader = proc.stdout.getReader();
  const dec = new TextDecoder();
  let buf = "";
  const deadline = Date.now() + 30_000;
  for (;;) {
    assert(Date.now() < deadline, "server 启动超时");
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value);
    const m = buf.match(/listening on (http:\/\/127\.0\.0\.1:\d+)/);
    if (m) return m[1];
  }
  throw new Error(`server 未能启动，输出：${buf.slice(0, 2000)}（dataDir=${dataDir}）`);
}

export interface RepoOptions {
  name?: string;
  localPath?: string;
  model?: string;
  alwaysRecommended?: boolean;
}

export async function createLocalRepo(baseUrl: string, localPath: string, o: RepoOptions = {}) {
  const r = await fetch(`${baseUrl}/api/repos`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: o.name ?? "e2e-repo",
      sourceType: "local",
      localPath,
      model: o.model ?? "opencode/big-pickle",
      alwaysRecommended: o.alwaysRecommended ?? true,
    }),
  });
  assert(r.ok, `创建仓库失败: ${r.status}`);
  const { repoId } = await r.json() as { repoId: number };
  return repoId;
}

export interface JobSnapshot {
  status: string;
  progress: {
    done: number; total: number; pct: number; pagesDone: number;
    tokens?: { input: number; output: number; total: number; calls: number };
  };
  error: string | null;
  steps: { kind: string; status: string; error: string | null }[];
}

export async function getJob(baseUrl: string, jobId: number): Promise<JobSnapshot> {
  const r = await fetch(`${baseUrl}/api/jobs/${jobId}`);
  const d = await r.json() as {
    job: { status: string; progress_json: string; error: string | null };
    steps: { kind: string; status: string; error: string | null }[];
  };
  return {
    status: d.job.status,
    progress: JSON.parse(d.job.progress_json || "{}"),
    error: d.job.error,
    steps: d.steps,
  };
}

export async function getJobId(baseUrl: string, repoId: number): Promise<number> {
  const r = await fetch(`${baseUrl}/api/repos/${repoId}`);
  const d = await r.json() as { jobs: { id: number }[] };
  assert(d.jobs.length > 0, "repo 未产生 job");
  return d.jobs[0].id;
}

/** 轮询直至条件满足或超时 */
export async function waitFor(
  fn: () => Promise<boolean>,
  timeoutMs = 60_000,
  intervalMs = 500,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`waitFor 超时（${timeoutMs}ms）`);
}
