// 调度器：持久化任务队列 + 额度暂停/续跑 + 模型失效处理（设计文档 §3.3、§3.2）。
// 状态机：queued → running → done | (waiting_quota ↔ queued) | model_expired/needs_attention → user resolves
import { db, cfg, touch } from "./db.ts";
import { publish } from "./events.ts";
import { classifyError, nextQuotaResetIso } from "./llm/classify.ts";
import { fetchFreeModels, recommend, type ModelInfo, type TokenUsage, type RunTaskOptions } from "./llm/opencode.ts";
import { ingestLocal, ingestRemote, readFilesCapped } from "./pipeline/ingest.ts";
import { generateStructure, generatePage, type PagePlan } from "./pipeline/llmtask.ts";
import { indexRepo } from "./pipeline/indexer.ts";
import { getSetting, setSetting } from "./db.ts";
import { repoSignature, isAncestor, hasCommonAncestor, commitsForFiles } from "./git/context.ts";
import { join } from "@std/path";

/** 本地仓库用 local_path；远程仓库用摄入时的浅克隆目录 */
function repoPath(r: { id: number; source_type?: string; local_path?: string | null }): string {
  if (r.local_path) return r.local_path;
  if (r.source_type === "remote") return join(cfg().dataDir, "repos", String(r.id), "repo");
  return "";
}

const TRANSIENT_MAX = 3;

let runningJobId: number | null = null;
let quotaTimers = new Map<number, ReturnType<typeof setTimeout>>();
let pollTimer: ReturnType<typeof setInterval> | null = null;

let syncTimer: ReturnType<typeof setInterval> | null = null;

export function start() {
  if (pollTimer || syncTimer) return; // 幂等：防止重复注册定时器
  recover();
  // 测试钩子：无网环境固定推荐模型
  const testRec = Deno.env.get("OPENWIKI_TEST_RECOMMENDED_MODEL");
  if (testRec) setSetting("recommended_model", testRec);
  void pollModels(); // 启动即巡检一次
  pollTimer = setInterval(() => void pollModels(), cfg().modelPollIntervalMs);
  // 自动增量：启动即检查一次，之后每 5 分钟
  void syncRepos();
  syncTimer = setInterval(() => void syncRepos(), 5 * 60_000);
  tick();
}

export function stop() {
  if (pollTimer) clearInterval(pollTimer);
  if (syncTimer) clearInterval(syncTimer);
  pollTimer = null;
  syncTimer = null;
  for (const t of quotaTimers.values()) clearTimeout(t);
  quotaTimers = new Map();
}

/** 崩溃恢复：running → queued（断点续跑与额度续跑共用同一 checkpoint 机制） */
function recover() {
  const d = db();
  d.prepare("UPDATE job_step SET status='pending' WHERE status='running'").run();
  d.prepare("UPDATE job SET status='queued' WHERE status='running'").run();
  // 未到期的额度等待保持原状并重新挂定时器
  const rows = d.prepare(
    "SELECT id, resume_at FROM job WHERE status='waiting_quota' AND resume_at IS NOT NULL",
  ).all() as { id: number; resume_at: string }[];
  for (const r of rows) scheduleQuotaResume(r.id, r.resume_at);
  // 已到期的额度等待 → 直接重新排队
  d.prepare(
    "UPDATE job SET status='queued', resume_at=NULL WHERE status='waiting_quota' AND resume_at <= datetime('now')",
  ).run();
  // 任务中断后，没有活动任务的知识库回到 ready，否则自动增量再也不会检查它
  d.prepare(`
    UPDATE repo SET status='ready' WHERE status IN ('generating','ingested')
      AND id NOT IN (SELECT repo_id FROM job WHERE status IN ('queued','running','waiting_quota'))
  `).run();
}

function jobEvent(jobId: number, status: string, detail?: string) {
  const job = db().prepare("SELECT progress_json FROM job WHERE id=?").get(jobId) as
    | { progress_json: string }
    | undefined;
  publish({
    type: "job:update",
    jobId,
    status,
    progress: job ? JSON.parse(job.progress_json || "{}") : {},
    detail,
  });
}

// ---------- 队列驱动 ----------

export function tick() {
  if (runningJobId !== null) return;
  const next = db().prepare(
    "SELECT id FROM job WHERE status='queued' ORDER BY id LIMIT 1",
  ).get() as { id: number } | undefined;
  if (next) void runJob(next.id);
}

/** 自动增量：检测指纹变化并入队 enhance；分支回退/分叉时暂停，避免旧分支污染。 */
export async function syncRepos(): Promise<void> {
  const d = db();
  const model = getSetting("recommended_model");
  if (!model) return;
  const rows = d.prepare(`
    SELECT id, source_type, local_path, git_head, git_branch, git_sync_state, content_sig FROM repo
    WHERE status='ready' AND auto_sync=1 AND locked=0
  `).all() as {
    id: number; source_type?: string; local_path: string | null; git_head: string | null;
    git_branch: string | null; git_sync_state: string | null; content_sig: string | null;
  }[];
  for (const r of rows) {
    const localPath = repoPath(r);
    if (!localPath) continue;
    const busy = d.prepare(
      "SELECT id FROM job WHERE repo_id=? AND status IN ('queued','running','waiting_quota') LIMIT 1",
    ).get(r.id);
    if (busy) continue;
    const { head, branch, sig } = repoSignature(localPath);
    if (r.content_sig && sig === r.content_sig) {
      if (r.git_sync_state !== "ok") d.prepare("UPDATE repo SET git_sync_state='ok' WHERE id=?").run(r.id);
      continue;
    }
    if (!r.content_sig) {
      d.prepare("UPDATE repo SET git_head=?, git_branch=?, content_sig=?, git_sync_state='ok' WHERE id=?")
        .run(head, branch, sig, r.id);
      continue;
    }
    if (r.git_head && head && isAncestor(localPath, head, r.git_head)) {
      d.prepare("UPDATE repo SET git_sync_state='regressed' WHERE id=?").run(r.id);
      console.log(`[scheduler] repo ${r.id} 切回旧提交 ${head.slice(0, 8)}，跳过自动增量`);
      continue;
    }
    if (r.git_head && head && head !== r.git_head && !hasCommonAncestor(localPath, head, r.git_head)) {
      d.prepare("UPDATE repo SET git_sync_state='diverged' WHERE id=?").run(r.id);
      console.log(`[scheduler] repo ${r.id} HEAD 分叉，暂停自动增量`);
      continue;
    }
    const trigger = commitsForFiles(r.id, []).find((c) => c.hash.startsWith(head)) ??
      commitsForFiles(r.id, [])[0];
    const res = d.prepare("INSERT INTO job(repo_id,kind,model,enhance) VALUES(?,?,?,1)").run(r.id, "wiki", model);
    const jobId = Number(res.lastInsertRowid);
    // 只在任务真正完成后提升基线；失败/暂停时保留旧 content_sig/git_head 以便重新触发增量
    d.prepare(`
      UPDATE repo SET pending_sig=?, pending_head=?, git_branch=?, git_sync_state='ok',
        trigger_hash=?, trigger_message=? WHERE id=?
    `).run(sig, head, branch, trigger?.hash ?? head, trigger?.subject ?? "", r.id);
    publish({ type: "repo:update", repoId: r.id, status: "generating" });
    publish({ type: "job:update", jobId, status: "queued", progress: {} });
    console.log(`[scheduler] auto-enhance repo ${r.id}: ${head.slice(0, 8)} ${trigger?.subject ?? ""}`);
  }
  tick();
}

async function runJob(jobId: number) {
  runningJobId = jobId;
  try {
    await executeJob(jobId);
  } catch (e) {
    // executeJob 内部已处理分类；此处兜底
    touch("job", jobId, { status: "error", error: String((e as Error).message).slice(0, 2000) });
    jobEvent(jobId, "error", String((e as Error).message));
  } finally {
    runningJobId = null;
    setTimeout(tick, 100);
  }
}

async function executeJob(jobId: number) {
  const d = db();
  const job = d.prepare("SELECT * FROM job WHERE id=?").get(jobId) as unknown as JobRow | undefined;
  if (!job || job.status === "cancelled") return;
  touch("job", jobId, { status: "running" });
  jobEvent(jobId, "running");

  // 每轮重新取步骤：页面步骤由 structure 完成后动态创建（deepwiki 模式）
  for (;;) {
    const steps = d.prepare("SELECT * FROM job_step WHERE job_id=? ORDER BY seq").all(jobId) as unknown as StepRow[];
    if (!steps.length) {
      insertStep(jobId, 0, "ingest", "摄入仓库（repomix 打包）");
      insertStep(jobId, 1, "structure", "生成 wiki 结构");
      continue;
    }
    const next = steps.find((s) => s.status !== "done" && s.status !== "cancelled");
    if (!next) break; // 全部完成
    const job2 = d.prepare("SELECT * FROM job WHERE id=?").get(jobId) as unknown as JobRow | undefined;
    if (!job2 || job2.status === "cancelled") return; // 用户取消：不能继续跑步骤或标记为 done
    const outcome = await executeStep(job2, next);
    if (outcome === "pause" || outcome === "abort") return; // waiting_quota / needs_attention：任务挂起
    // continue → 回到循环重试该步（瞬时重试 / 模型已切换）
  }

  const jobFinal = d.prepare("SELECT status FROM job WHERE id=?").get(jobId) as { status: string } | undefined;
  if (!jobFinal || jobFinal.status === "cancelled") return;
  touch("job", jobId, { status: "done" });
  const repoRow = d.prepare("SELECT id, source_type, local_path, pending_sig, pending_head FROM repo WHERE id=?").get(job.repo_id) as
    | { id: number; source_type?: string; local_path: string | null; pending_sig: string | null; pending_head: string | null }
    | undefined;
  const finalPath = repoRow ? repoPath(repoRow) : "";
  if (finalPath) {
    const { head, branch, sig } = repoSignature(finalPath);
    d.prepare(`UPDATE repo SET status='ready', git_head=?, git_branch=?, content_sig=?,
      pending_sig=NULL, pending_head=NULL, git_sync_state='ok', last_generated_at=datetime('now') WHERE id=?`)
      .run(repoRow?.pending_head ?? head, branch, repoRow?.pending_sig ?? sig, job.repo_id);
  } else {
    d.prepare("UPDATE repo SET status='ready', pending_sig=NULL, pending_head=NULL WHERE id=?").run(job.repo_id);
  }
  jobEvent(jobId, "done");
  publish({ type: "repo:update", repoId: job.repo_id, status: "ready" });
}

type Outcome = "continue" | "pause" | "abort";

async function executeStep(job: JobRow, step: StepRow): Promise<Outcome> {
  const d = db();
  touch("job_step", step.id, { status: "running", model: job.model });
  publish({ type: "step:update", jobId: job.id, stepId: step.id, status: "running", title: step.title });

  const onEvent: NonNullable<RunTaskOptions["onEvent"]> = (e) => {
    if (e.kind === "usage" && e.usage) {
      addTokenUsage(job.id, e.usage);
      return;
    }
    publish({ type: "step:update", jobId: job.id, stepId: step.id, status: "running", title: step.title, detail: e.text.slice(0, 200) });
  };

  try {
    const output = await dispatchStep(job, step, onEvent);
    touch("job_step", step.id, { status: "done", output: output.slice(0, 100_000) });
    updateProgress(job.id, step);
    publish({ type: "step:update", jobId: job.id, stepId: step.id, status: "done", title: step.title });
    return "continue";
  } catch (e) {
    return handleStepError(job, step, e);
  }
}

async function dispatchStep(job: JobRow, step: StepRow, onEvent: NonNullable<RunTaskOptions["onEvent"]>): Promise<string> {
  const d = db();
  const repo = d.prepare("SELECT * FROM repo WHERE id=?").get(job.repo_id) as unknown as RepoRow;
  switch (step.kind) {
    case "ingest": {
      const result = repo.source_type === "remote"
        ? await ingestRemote(repo.id, repo.source_url!, (m) => onEvent({ kind: "status", text: m }))
        : await ingestLocal(repo.id, repo.local_path!, (m) => onEvent({ kind: "status", text: m }));
      db().prepare("UPDATE repo SET status='ingested' WHERE id=?").run(repo.id);
      publish({ type: "repo:update", repoId: repo.id, status: "ingested" });
      return JSON.stringify(result);
    }
    case "structure": {
      const ingest = JSON.parse(stepOutput(job.id, "ingest")) as IngestLike;
      // 增量：把上次生成的 wiki 页面也作为升级参考，保留优质内容
      const dbPages = job.enhance
        ? (d.prepare(
            "SELECT title, content_md FROM wiki_page WHERE repo_id=? AND status='done' ORDER BY order_idx LIMIT 14",
          ).all(repo.id) as { title: string; content_md: string | null }[])
            .map((p) => ({ path: `wiki/${p.title}`, title: p.title, content: (p.content_md ?? "").slice(0, 6000) }))
        : [];
      const seen = new Set(dbPages.map((p) => p.title));
      const repoPages = job.enhance ? (ingest.existingWiki ?? []).filter((p) => !seen.has(p.title)) : [];
      const existing = job.enhance ? [...dbPages, ...repoPages] : [];
      const plans = await generateStructure(job.model!, repo.name, ingest.tree, ingest.readme, existing, onEvent);
      persistPlans(repo.id, job.id, plans);
      return JSON.stringify({ pageCount: plans.length, enhanced: existing.length > 0 });
    }
    case "page": {
      const plan = JSON.parse(step.input!) as PagePlan;
      const ingest = JSON.parse(stepOutput(job.id, "ingest")) as IngestLike;
      const parents = plan.parent_key ? collectParentSummaries(repo.id, plan.parent_key) : [];
      const files = await readFilesCapped(ingest.localPath, plan.file_refs);
      // enhance 模式：把标题最接近的现有页原文作为升级参考
      const existingOriginal = job.enhance
        ? (ingest.existingWiki ?? []).find((w) =>
            w.title === plan.title || w.path.includes(plan.key) || plan.title.includes(w.title)
          )?.content ?? null
        : null;
      const content = await generatePage(job.model!, repo.name, plan, files, parents, existingOriginal, onEvent);
      db().prepare(
        "UPDATE wiki_page SET content_md=?, content_md_en=?, status='done', updated_at=datetime('now') WHERE repo_id=? AND page_key=?",
      ).run(content.zh, content.en, repo.id, plan.key);
      publish({ type: "page:update", repoId: repo.id, pageKey: plan.key, status: "done" });
      return JSON.stringify({ chars: content.zh.length, charsEn: content.en.length });
    }
    case "index": {
      const ingest = JSON.parse(stepOutput(job.id, "ingest")) as IngestLike;
      const count = await indexRepo(repo.id, ingest.localPath, ingest.files);
      return JSON.stringify({ chunks: count });
    }
    default:
      throw new Error(`未知步骤类型 ${step.kind}`);
  }
}

interface IngestLike {
  localPath: string;
  packedPath: string;
  files: string[];
  tree: string;
  stats: { totalFiles: number; totalCharacters: number; totalTokens: number };
  suspicious: string[];
  readme: string | null;
  existingWiki?: { path: string; title: string; content: string }[];
}

interface JobRow {
  id: number; repo_id: number; kind: string; status: string;
  model: string | null; always_recommended: number; enhance: number;
  progress_json: string; error: string | null; resume_at: string | null;
}
interface StepRow {
  id: number; job_id: number; seq: number; kind: string; title: string;
  status: string; input: string | null; output: string | null; error: string | null;
}
interface RepoRow {
  id: number; name: string; source_type: string; source_url: string | null; local_path: string | null; status: string;
}

function stepOutput(jobId: number, kind: string): string {
  const row = db().prepare(
    "SELECT output FROM job_step WHERE job_id=? AND kind=? AND status='done' ORDER BY seq DESC LIMIT 1",
  ).get(jobId, kind) as { output: string } | undefined;
  if (!row) throw new Error(`前置步骤 ${kind} 未完成`);
  return row.output;
}

function collectParentSummaries(repoId: number, pageKey: string): string[] {
  const out: string[] = [];
  let cur = pageKey;
  for (let i = 0; i < 5; i++) {
    const p = db().prepare("SELECT parent_key, title, summary FROM wiki_page WHERE repo_id=? AND page_key=?")
      .get(repoId, cur) as { parent_key: string | null; title: string; summary: string | null } | undefined;
    if (!p) break;
    out.unshift(`${p.title}：${p.summary ?? ""}`);
    if (!p.parent_key) break;
    cur = p.parent_key;
  }
  return out;
}

function persistPlans(repoId: number, jobId: number, plans: PagePlan[]) {
  const d = db();
  d.prepare("DELETE FROM wiki_page WHERE repo_id=? AND status='planned'").run(repoId);
  const ins = d.prepare(`
    INSERT INTO wiki_page(repo_id, page_key, title, title_en, parent_key, order_idx, summary, summary_en, file_refs, status)
    VALUES(?,?,?,?,?,?,?,?,?, 'planned')
    ON CONFLICT(repo_id, page_key) DO UPDATE SET
      title=excluded.title, title_en=excluded.title_en, parent_key=excluded.parent_key, order_idx=excluded.order_idx,
      summary=excluded.summary, summary_en=excluded.summary_en, file_refs=excluded.file_refs, updated_at=datetime('now')
  `);
  // 防止多次增量后产生同名重复页：同名计划复用已有 page_key，并去除重复标题
  const done = d.prepare("SELECT page_key, title FROM wiki_page WHERE repo_id=? AND status='done'").all(repoId) as
    { page_key: string; title: string }[];
  const seenTitles = new Set<string>();
  const cleanPlans = plans
    .filter((p) => { const k = p.title.trim(); if (seenTitles.has(k)) return false; seenTitles.add(k); return true; })
    .map((p) => {
      const hit = done.find((e) => e.title === p.title && e.page_key !== p.key);
      return hit ? { ...p, key: hit.page_key } : p;
    });
  let seq = 0;
  cleanPlans.forEach((p, i) => {
    ins.run(repoId, p.key, p.title, p.title_en ?? p.title, p.parent_key, i, p.summary, p.summary_en ?? p.summary, JSON.stringify(p.file_refs));
    // 已完成的页面不重建步骤（断点续跑：重跑 structure 不重复烧额度）
    const existing = d.prepare(
      "SELECT status FROM wiki_page WHERE repo_id=? AND page_key=?",
    ).get(repoId, p.key) as { status: string } | undefined;
    if (existing?.status !== "done") {
      const nextSeq = 2 + seq;
      if (!d.prepare("SELECT 1 FROM job_step WHERE job_id=? AND kind='page' AND json_extract(input,'$.key')=?")
        .get(jobId, p.key)) {
        insertStep(jobId, nextSeq, "page", `生成页面：${p.title}`, JSON.stringify(p));
        seq++;
      }
    }
  });
  // index 步骤置于所有页面之后
  const maxSeq = d.prepare("SELECT MAX(seq) m FROM job_step WHERE job_id=?").get(jobId) as { m: number | null };
  if (!d.prepare("SELECT 1 FROM job_step WHERE job_id=? AND kind='index'").get(jobId)) {
    insertStep(jobId, (maxSeq.m ?? 1) + 1, "index", "建立本地检索索引");
  }
}

function insertStep(jobId: number, seq: number, kind: string, title: string, input?: string) {
  db().prepare(
    "INSERT INTO job_step(job_id, seq, kind, title, input) VALUES(?,?,?,?,?)",
  ).run(jobId, seq, kind, title, input ?? null);
}

/** 累加 token 消耗到 job 进度（每次 LLM 调用实时落库 + SSE 推送） */
function addTokenUsage(jobId: number, usage: TokenUsage) {
  const row = db().prepare("SELECT progress_json FROM job WHERE id=?").get(jobId) as
    | { progress_json: string }
    | undefined;
  if (!row) return;
  const p = JSON.parse(row.progress_json || "{}") as Record<string, unknown>;
  const prev = (p.tokens ?? {}) as Partial<TokenUsage> & { calls?: number };
  p.tokens = {
    input: (prev.input ?? 0) + usage.input,
    output: (prev.output ?? 0) + usage.output,
    total: (prev.total ?? 0) + usage.total,
    calls: (prev.calls ?? 0) + 1,
  };
  touch("job", jobId, { progress_json: JSON.stringify(p) });
  publish({ type: "job:update", jobId, status: "running", progress: p });
}

function updateProgress(jobId: number, justDone: StepRow) {
  const d = db();
  const total = (d.prepare("SELECT COUNT(*) c FROM job_step WHERE job_id=? AND kind IN ('ingest','structure','page','index')")
    .get(jobId) as { c: number }).c;
  const done = (d.prepare("SELECT COUNT(*) c FROM job_step WHERE job_id=? AND status='done'")
    .get(jobId) as { c: number }).c;
  const pages = d.prepare("SELECT COUNT(*) c FROM wiki_page WHERE repo_id=(SELECT repo_id FROM job WHERE id=?) AND status='done'")
    .get(jobId) as { c: number };
  const cur = d.prepare("SELECT progress_json FROM job WHERE id=?").get(jobId) as
    | { progress_json: string }
    | undefined;
  const tokens = cur
    ? (JSON.parse(cur.progress_json || "{}").tokens ?? { input: 0, output: 0, total: 0, calls: 0 })
    : { input: 0, output: 0, total: 0, calls: 0 };
  const progress = {
    done, total,
    current: justDone.title,
    pagesDone: pages.c,
    pct: total ? Math.round((done / total) * 100) : 0,
    tokens,
  };
  touch("job", jobId, { progress_json: JSON.stringify(progress) });
  jobEvent(jobId, "running");
}

// ---------- 错误处理：分类 → 等额度 / 等模型 / 重试 ----------

function handleStepError(job: JobRow, step: StepRow, e: unknown): Outcome {
  const msg = String((e as Error).message ?? e);
  const cls = classifyError(msg);
  touch("job_step", step.id, { status: "pending", error: msg.slice(0, 1000) });

  if (cls === "quota_exhausted") {
    const resumeAt = nextQuotaResetIso();
    touch("job", job.id, { status: "waiting_quota", resume_at: resumeAt, error: msg.slice(0, 1000) });
    touch("job_step", step.id, { status: "waiting_quota" });
    scheduleQuotaResume(job.id, resumeAt);
    jobEvent(job.id, "waiting_quota", `免费额度耗尽，${resumeAt}（UTC）重置后自动续跑`);
    return "pause";
  }

  if (cls === "model_expired") {
    if (job.always_recommended) {
      // 简报第 9 条：勾选「始终用推荐模型」→ 自动替换续跑（仅在推荐有效且不同时）
      const rec = currentRecommendation();
      if (rec && rec !== job.model) {
        touch("job", job.id, { model: rec, error: `模型失效自动切换 → ${rec}` });
        jobEvent(job.id, "running", `模型失效，已自动切换到推荐模型 ${rec}`);
        return "continue"; // 回到循环重试该步
      }
    }
    touch("job", job.id, { status: "model_expired", error: msg.slice(0, 1000) });
    jobEvent(job.id, "model_expired", `模型 ${job.model} 已失效，请选择新模型`);
    return "abort";
  }

  if (cls === "transient") {
    const prog = JSON.parse(job.progress_json || "{}") as { attempts?: Record<string, number> };
    prog.attempts = prog.attempts ?? {};
    prog.attempts[step.kind] = (prog.attempts[step.kind] ?? 0) + 1;
    touch("job", job.id, { progress_json: JSON.stringify(prog) });
    if (prog.attempts[step.kind] <= TRANSIENT_MAX) {
      jobEvent(job.id, "running", `瞬时错误，重试 ${prog.attempts[step.kind]}/${TRANSIENT_MAX}`);
      return "continue";
    }
  }

  touch("job", job.id, { status: "error", error: msg.slice(0, 2000) });
  // 失败后恢复知识库状态，避免卡在 ingested 导致自动增量失效
  db().prepare(`
    UPDATE repo SET status='ready' WHERE id=? AND status IN ('generating','ingested')
      AND id NOT IN (SELECT repo_id FROM job WHERE status IN ('queued','running','waiting_quota'))
  `).run(job.repo_id);
  jobEvent(job.id, "error", msg.slice(0, 300));
  return "abort";
}

// ---------- 额度重置定时器 ----------

function scheduleQuotaResume(jobId: number, resumeAtIso: string) {
  const delay = Math.max(0, new Date(resumeAtIso).getTime() - Date.now());
  const existing = quotaTimers.get(jobId);
  if (existing) clearTimeout(existing);
  const t = setTimeout(() => {
    quotaTimers.delete(jobId);
    const j = db().prepare("SELECT status FROM job WHERE id=?").get(jobId) as { status: string } | undefined;
    if (j?.status === "waiting_quota") {
      touch("job", jobId, { status: "queued", resume_at: null });
      jobEvent(jobId, "queued", "额度重置窗口到达，任务恢复排队");
      tick();
    }
  }, Math.min(delay + 5000, 2_147_000_000)); // setTimeout 上限防护
  quotaTimers.set(jobId, t);
}

// ---------- 模型巡检（简报第 9 条） ----------

function currentRecommendation(): string | null {
  const raw = getSetting("recommended_model");
  return raw ?? null;
}

async function pollModels() {
  try {
    const { models, recommended } = await fetchFreeModels();
    const prev = getSetting("recommended_model");
    setSetting("recommended_model", recommended?.id ?? "");
    setSetting("free_models", JSON.stringify(models.map((m) => m.id)));
    db().prepare(
      "INSERT INTO model_cache(id, fetched_at, models_json, recommended) VALUES(1, datetime('now'), ?, ?) " +
        "ON CONFLICT(id) DO UPDATE SET fetched_at=datetime('now'), models_json=excluded.models_json, recommended=excluded.recommended",
    ).run(JSON.stringify(models), recommended?.id ?? null);
    publish({ type: "model:update", recommended: recommended?.id ?? null, freeCount: models.length, note: prev && prev !== recommended?.id ? `推荐模型变化：${prev} → ${recommended?.id}` : undefined });

    // 依赖失效模型的挂起任务处理
    const freeIds = new Set(models.map((m) => m.id));
    const affected = db().prepare(
      "SELECT id, model, status, always_recommended FROM job WHERE model IS NOT NULL AND status IN ('queued','waiting_quota','model_expired')",
    ).all() as { id: number; model: string; status: string; always_recommended: number }[];
    for (const j of affected) {
      const short = j.model.split("/").pop() ?? j.model;
      const dead = ![...freeIds].some((f) => f.includes(short) || short.includes(f.split("/").pop() ?? ""));
      if (dead && j.status !== "model_expired") {
        if (j.always_recommended) {
          if (recommended?.id) {
            touch("job", j.id, { model: recommended.id });
            jobEvent(j.id, "queued", `巡检：模型 ${j.model} 已下线，自动切换 ${recommended.id}`);
          }
        } else {
          touch("job", j.id, { status: "model_expired", error: `模型 ${j.model} 已从免费清单下线` });
          jobEvent(j.id, "model_expired", `模型 ${j.model} 已下线，请选择新模型`);
        }
      }
    }
  } catch (e) {
    console.error("[scheduler] 模型巡检失败", (e as Error).message);
  }
}

export async function refreshModelsNow(): Promise<{ models: ModelInfo[]; recommended: string | null }> {
  // 直接拉取完整清单（含上下文长度等元数据），settings 里只存 id 列表作展示缓存
  const { models, recommended } = await fetchFreeModels();
  if (models.length) {
    return { models, recommended: recommended?.id ?? currentRecommendation() };
  }
  // 网络不可用：退回缓存的 id 列表（无元数据）
  const raw = getSetting("free_models");
  const ids: string[] = raw ? JSON.parse(raw) : [];
  const fallback = ids.map((id) => ({ id, provider: id.split("/")[0], free: true }));
  return { models: fallback, recommended: currentRecommendation() };
}
