// 用本机 OpenWiki 桌面 App 生成「当前仓库自身」的 wiki，并导出到 docs/example-wiki。
// 这样示例内容始终来自真实仓库全量内容，且每次重跑都是对 App 真实生成管线的端到端验证。
//
// 用法：
//   deno run -A scripts/gen-example-wiki.ts                 # 用 App 当前推荐的免费模型
//   deno run -A scripts/gen-example-wiki.ts --model opencode/big-pickle
//   OPENWIKI_PORT=41888 deno run -A scripts/gen-example-wiki.ts
//
// 前置条件：/Applications/OpenWiki.app 已启动（本地服务 127.0.0.1:41888），且能访问免费模型。
const args = Deno.args;
const modelArgIdx = args.indexOf("--model");
const modelOverride = modelArgIdx >= 0 ? args[modelArgIdx + 1] : undefined;

// scripts/ 的上一级即仓库根目录
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const PORT = Deno.env.get("OPENWIKI_PORT") || "41888";
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = `${ROOT}/docs/example-wiki`;
const NAME = "openwiki-self";
const TIMEOUT_MS = 15 * 60 * 1000;

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(BASE + path, init);
  const text = await res.text();
  if (!res.ok) throw new Error(`${path} → ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text) as T;
}

const jsonInit = (body: unknown, method = "POST"): RequestInit => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

// 1. 确认本机 App 在运行
interface Info { version: string }
let info: Info;
try {
  info = await api<Info>("/api/info");
} catch (e) {
  console.error(`!! 本机 App 未运行（${BASE}）：${(e as Error).message}`);
  console.error("   请先启动 /Applications/OpenWiki.app，再执行本脚本。");
  Deno.exit(1);
}
console.log(`>> 使用本机 App（server v${info.version} @ ${BASE}）`);

// 2. 选模型
const models = await api<{ recommended?: string; models?: { id: string }[] }>("/api/models");
const model = modelOverride || models.recommended || models.models?.[0]?.id;
if (!model) {
  console.error("!! App 无可用模型，请在「模型管理」页选择后再试。");
  Deno.exit(2);
}
console.log(`>> 模型：${model}`);

// 3. 复用已有知识库；--fresh 时删除并从当前全量内容重新生成
const fresh = args.includes("--fresh");
const repos = await api<{ repos: { id: number; name: string; status: string }[] }>("/api/repos");
let existing = repos.repos.find((r) => r.name === NAME);
if (existing && fresh) {
  await api(`/api/repos/${existing.id}`, { method: "DELETE" });
  console.log(`>> 删除旧知识库 #${existing.id}`);
  existing = undefined;
}

let repoId: number;
let jobId = 0;
if (existing) {
  repoId = existing.id;
  const detail = await api<{ jobs: { id: number; status: string }[] }>(`/api/repos/${repoId}`);
  const job = detail.jobs?.[0];
  if (job && ["queued", "running", "waiting_quota"].includes(job.status)) {
    jobId = job.id; // 仍在生成，等待完成
    console.log(`>> 复用进行中的任务 repo=${repoId} job=${jobId}（status=${job.status}）`);
  } else {
    console.log(`>> 复用已就绪知识库 #${repoId}（仓库已变更时请用 --fresh 强制重生成）`);
  }
} else {
  const created = await api<{ repoId: number; jobId: { id: number } }>(
    "/api/repos",
    jsonInit({
      name: NAME,
      sourceType: "local",
      localPath: ROOT,
      model,
      alwaysRecommended: true,
    }),
  );
  repoId = created.repoId;
  jobId = created.jobId.id;
  console.log(`>> 已创建任务 repo=${repoId} job=${jobId}，等待生成完成…`);
}

// 4. 轮询任务状态
const deadline = Date.now() + TIMEOUT_MS;
let lastStatus = "";
while (jobId > 0 && Date.now() < deadline) {
  const { job, steps } = await api<{
    job: { status: string; error?: string; progress_json?: string };
    steps: { status: string; title: string }[];
  }>(`/api/jobs/${jobId}`);
  if (job.status !== lastStatus) {
    const done = steps.filter((s) => s.status === "done").length;
    console.log(`   status=${job.status} 步骤 ${done}/${steps.length}`);
    lastStatus = job.status;
  }
  if (job.status === "done" || job.status === "error" || job.status === "cancelled") {
    if (job.status !== "done") {
      console.error(`!! 生成未成功：${job.status} ${job.error ?? ""}`);
      Deno.exit(3);
    }
    break;
  }
  await new Promise((r) => setTimeout(r, 3000));
}
if (Date.now() >= deadline) {
  console.error(`!! 生成超时（${TIMEOUT_MS / 60000} 分钟）`);
  Deno.exit(4);
}

// 6. 导出每个页面（通过 App 的读页接口）
const detail = await api<{
  pages: { page_key: string; title: string; title_en?: string; summary?: string; summary_en?: string }[];
}>(`/api/repos/${repoId}`);
const pages: {
  key: string; title: string; titleEn: string; summary: string; summaryEn: string;
  content: string; contentEn: string; file: string;
}[] = [];
let n = 0;
for (const p of detail.pages) {
  const base = `/api/repos/${repoId}/pages/${encodeURIComponent(p.page_key)}`;
  const [zhRes, enRes] = await Promise.all([
    api<{ page: { status: string; content_md: string | null } }>(`${base}?lang=zh`),
    api<{ page: { content_md: string | null; title: string; summary: string } }>(`${base}?lang=en`),
  ]);
  if (zhRes.page.status !== "done") continue;
  n++;
  const file = `${String(n).padStart(2, "0")}-${p.page_key.replace(/[^\w\u4e00-\u9fa5-]/g, "_")}.md`;
  pages.push({
    key: p.page_key,
    title: p.title,
    titleEn: p.title_en || p.title,
    summary: p.summary ?? "",
    summaryEn: p.summary_en || p.summary || "",
    content: zhRes.page.content_md ?? "",
    contentEn: enRes.page.content_md || zhRes.page.content_md || "",
    file,
  });
}
if (!pages.length) {
  console.error("!! 没有已完成的页面，未导出");
  Deno.exit(5);
}

// 7. 写入 docs/example-wiki（记录旧文件清单以验证增量）
const oldFiles = new Set<string>();
const oldEnFiles = new Set<string>();
try {
  for await (const e of Deno.readDir(OUT)) if (e.isFile && e.name.endsWith(".md")) oldFiles.add(e.name);
} catch { /* 目录不存在 */ }
try {
  for await (const e of Deno.readDir(`${OUT}/en`)) if (e.isFile && e.name.endsWith(".md")) oldEnFiles.add(e.name);
} catch { /* 目录不存在 */ }
await Deno.mkdir(OUT, { recursive: true });

const now = new Date().toISOString();
const toc: string[] = [
  "# OpenWiki 示例输出",
  "",
  `> 本目录由 \`scripts/gen-example-wiki.ts\` 调用**本机 OpenWiki 桌面 App** 对**本仓库全量内容**真实生成并导出（非 fake 演示内容）。`,
  `> 每次重跑都会从当前仓库重新生成，可用于验证新增内容是否被增量纳入。`,
  `> 生成时间：${now} · 模型：\`${model}\` · 页面：${pages.length} · 中英双语`,
  "",
  "| # | 页面（中文 / English） | 说明 |",
  "|---|---|---|",
];
await Deno.mkdir(`${OUT}/en`, { recursive: true });
const enToc: string[] = [
  "# OpenWiki example wiki",
  "",
  `> Generated by the local OpenWiki app from this repository's full contents. Both languages are generated together.`,
  `> Generated: ${now} · model: \`${model}\` · pages: ${pages.length}`,
  "",
  "| # | Page | Summary |",
  "|---|---|---|",
];
for (const [i, p] of pages.entries()) {
  await Deno.writeTextFile(`${OUT}/${p.file}`, p.content);
  await Deno.writeTextFile(`${OUT}/en/${p.file}`, p.contentEn);
  toc.push(`| ${i + 1} | [${p.title}](${p.file}) / [${p.titleEn}](en/${p.file}) | ${p.summary} |`);
  enToc.push(`| ${i + 1} | [${p.titleEn}](${p.file}) | ${p.summaryEn} |`);
}
await Deno.writeTextFile(`${OUT}/README.md`, toc.join("\n") + "\n");
await Deno.writeTextFile(`${OUT}/en/README.md`, enToc.join("\n") + "\n");

const written = new Set(pages.map((p) => p.file));
for (const f of oldFiles) {
  if (f !== "README.md" && !written.has(f)) await Deno.remove(`${OUT}/${f}`);
}
for (const f of oldEnFiles) {
  if (f !== "README.md" && !written.has(f)) await Deno.remove(`${OUT}/en/${f}`);
}
const added = [...written].filter((f) => !oldFiles.has(f));
const removed = [...oldFiles].filter((f) => !written.has(f) && f !== "README.md");
console.log(`>> 导出 ${pages.length} 页到 ${OUT}`);
if (added.length) console.log(`>> 新页面（增量）：${added.join(", ")}`);
if (removed.length) console.log(`>> 旧页面已移除：${removed.join(", ")}`);

// 8. 同步更新 README / README.en 的页面清单（标记之间自动维护，含中英双链）
const MARK_START = "<!-- example-wiki:start -->";
const MARK_END = "<!-- example-wiki:end -->";
function tableFor(zh: boolean): string {
  const rows = [zh ? "| 页面（中文 / English） | 说明 |" : "| Page (English / 中文) | Summary |", "|---|---|"];
  for (const p of pages) {
    const zhLink = `[${p.title}](docs/example-wiki/${p.file})`;
    const enLink = `[${p.titleEn}](docs/example-wiki/en/${p.file})`;
    rows.push(`| ${zh ? `${zhLink} / ${enLink}` : `${enLink} / ${zhLink}`} | ${
      zh ? p.summary : p.summaryEn
    } |`);
  }
  return rows.join("\n");
}
async function patchReadme(file: string, zh: boolean) {
  try {
    const path = `${ROOT}/${file}`;
    const text = await Deno.readTextFile(path);
    const s = text.indexOf(MARK_START);
    const e = text.indexOf(MARK_END);
    if (s < 0 || e < 0) {
      console.warn(`!! ${file} 缺少 example-wiki 标记，跳过自动更新`);
      return;
    }
    const next = text.slice(0, s + MARK_START.length) + "\n\n" + tableFor(zh) + "\n\n" + text.slice(e);
    await Deno.writeTextFile(path, next);
    console.log(`>> 已更新 ${file} 的示例页面清单`);
  } catch (err) {
    console.warn(`!! 更新 ${file} 失败：${(err as Error).message}`);
  }
}
await patchReadme("README.md", true);
await patchReadme("README.en.md", false);
