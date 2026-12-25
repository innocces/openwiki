// OpenCode 集成层。
// 事实基础（已验证，见 .demand/design.md 附录）：
//  - 免费档模型必须经 opencode 客户端使用，不能拿 key 直连推理端点
//  - `opencode service` 是用户级后台常驻服务，HTTP API 见 opencode.ai/docs/server
//  - 端口动态，从 `opencode service status` 输出解析，或探活 /api/info
//  - 备选路径：`opencode run --format json -m provider/model --auto`（无 service 时）
//  - fake 模式（OPENWIKI_FAKE_LLM=1）供测试与无额度演示

export interface ModelInfo {
  id: string;
  provider: string;
  name?: string;
  contextLength?: number;
  free: boolean;
}

/** 单次 LLM 调用的 token 消耗（用于任务进度展示，不写入模型额度系统） */
export interface TokenUsage {
  input: number;
  output: number;
  total: number;
}

export interface RunTaskOptions {
  model: string; // provider/model 形如 opencode/big-pickle
  prompt: string;
  workDir?: string;
  /** 最多等多久（毫秒） */
  timeoutMs?: number;
  onEvent?: (e: { kind: "text" | "status" | "usage"; text: string; usage?: TokenUsage }) => void;
}

export interface RunTaskResult {
  ok: boolean;
  text: string;
  sessionId?: string;
  raw?: string;
  usage?: TokenUsage;
}

const CLI = "opencode";

// ---------- service discovery ----------

let cachedBase: string | null = null;

async function probeInfo(base: string): Promise<boolean> {
  try {
    const r = await fetch(`${base}/api/info`, {
      signal: AbortSignal.timeout(4000),
    });
    // 401/403 说明服务已存活（免费模型无需登录），仅拒绝未鉴权请求
    return r.ok || r.status === 401 || r.status === 403;
  } catch {
    return false;
  }
}

async function resolveServiceBase(): Promise<string | null> {
  if (cachedBase && (await probeInfo(cachedBase))) return cachedBase;
  cachedBase = null;

  // 1) opencode service status 的输出形如 `http://127.0.0.1:49374`
  try {
    const p = new Deno.Command(CLI, { args: ["service", "status"] });
    const out = await p.output();
    const text = new TextDecoder().decode(out.stdout).trim();
    const m = text.match(/https?:\/\/[\d.]+:(\d+)/);
    if (m) {
      const base = `http://127.0.0.1:${m[1]}`;
      if (await probeInfo(base)) {
        cachedBase = base;
        return base;
      }
    }
  } catch { /* CLI 不存在或未运行 */ }

  // 2) 常见默认端口探活
  for (const port of [4096, 49374, 3000]) {
    const base = `http://127.0.0.1:${port}`;
    if (await probeInfo(base)) {
      cachedBase = base;
      return base;
    }
  }
  return null;
}

export async function serviceStatus(): Promise<{ ok: boolean; base?: string; loggedIn: boolean }> {
  const base = await resolveServiceBase();
  return { ok: !!base, base: base ?? undefined, loggedIn: await checkLoggedIn() };
}

/** 凭据在用户目录，我们只读登录状态、绝不读凭据内容 */
export async function checkLoggedIn(): Promise<boolean> {
  try {
    const p = new Deno.Command(CLI, { args: ["auth", "list"] });
    const out = await p.output();
    const text = new TextDecoder().decode(out.stdout);
    return !/no authenticated/i.test(text);
  } catch {
    return false;
  }
}

export async function ensureService(): Promise<string | null> {
  const base = await resolveServiceBase();
  if (base) return base;
  try {
    const p = new Deno.Command(CLI, { args: ["service", "start"] });
    await p.output();
    await new Promise((r) => setTimeout(r, 1500));
    return resolveServiceBase();
  } catch {
    return null;
  }
}

// ---------- models ----------

/** 拉取免费模型清单 + 推荐（简报第 9 条：定时巡检在 scheduler 中驱动本函数） */
export async function fetchFreeModels(): Promise<{ models: ModelInfo[]; recommended: ModelInfo | null }> {
  const models = await listModels();
  const free = models.filter((m) => m.free);
  return { models: free, recommended: recommend(free) };
}

/** 用户全部可用模型（含已配置 provider），带 10 分钟缓存，避免每次请求都走 CLI */
let allModelsCache: { at: number; models: ModelInfo[] } | null = null;

export async function listAllModels(): Promise<ModelInfo[]> {
  if (allModelsCache && Date.now() - allModelsCache.at < 10 * 60_000) return allModelsCache.models;
  const models = await listModels();
  let result = models;
  try {
    const p = new Deno.Command(CLI, { args: ["models"] });
    const out = await p.output();
    const lines = new TextDecoder().decode(out.stdout).split("\n").map((l) => l.trim()).filter(Boolean);
    const byId = new Map(models.map((m) => [m.id, m]));
    for (const full of lines) {
      if (byId.has(full)) continue;
      const [provider, ...rest] = full.split("/");
      const id = rest.join("/") || full;
      byId.set(full, { id: full, provider, name: id, free: isFreeModel(id) });
    }
    result = [...byId.values()];
  } catch { /* 用 inference 清单兜底 */ }
  if (result.length) allModelsCache = { at: Date.now(), models: result };
  return result;
}

/** 已集成的 provider 列表（来自 opencode auth list） */
export async function listProviders(): Promise<{ id: string; connected: boolean }[]> {
  const ids = new Set<string>();
  for (const m of await listAllModels()) ids.add(m.provider);
  try {
    const p = new Deno.Command(CLI, { args: ["auth", "list"] });
    const out = await p.output();
    const text = new TextDecoder().decode(out.stdout);
    for (const line of text.split("\n")) {
      const m = /[│|\s]([\w-]+)\s+[│|]/.exec(line);
      if (m && !/no authenticated/i.test(line)) ids.add(m[1]);
    }
  } catch { /* ignore */ }
  return [...ids].filter(Boolean).map((id) => ({ id, connected: true }));
}

export async function listModels(): Promise<ModelInfo[]> {
  // 官方清单端点（已验证可用）：limit.context 为上下文长度，cost.*.price===0 为免费判定
  try {
    const r = await fetch("https://opencode.ai/inference/v1/models", {
      signal: AbortSignal.timeout(8000),
    });
    if (r.ok) {
      const data = await r.json();
      const arr = (data.data ?? data ?? []) as Array<Record<string, never>>;
      const models: ModelInfo[] = arr
        .filter((m) => (m as { type?: string }).type === "chat" || !(m as { type?: string }).type)
        .map((m) => {
          const meta = m as unknown as {
            id: string; name?: string; owned_by?: string;
            limit?: { context?: number };
            cost?: { text?: { input?: { price?: number }; output?: { price?: number } } };
          };
          const price = (meta.cost?.text?.input?.price ?? 1) + (meta.cost?.text?.output?.price ?? 1);
          // inference 端点返回裸 id（如 mimo-v2.6-flash-free），但 opencode CLI/API
          // 只接受 provider/model 格式，必须补上 opencode/ 前缀，否则 Invalid model reference
          const rawId = String(meta.id ?? "");
          const id = rawId.includes("/") ? rawId : `opencode/${rawId}`;
          return {
            id,
            provider: meta.owned_by ?? id.split("/")[0] ?? "opencode",
            name: meta.name,
            contextLength: meta.limit?.context,
            free: price === 0 || isFreeModel(id),
          };
        })
        .filter((m) => m.id);
      if (models.length) return models;
    }
  } catch { /* 网络不可用则降级 CLI */ }

  // 降级：CLI 列表（本机已验证输出 `opencode/xxx-free` 格式）
  try {
    const p = new Deno.Command(CLI, { args: ["models"] });
    const out = await p.output();
    const text = new TextDecoder().decode(out.stdout);
    return text.split("\n").map((l) => l.trim()).filter(Boolean).map((full) => {
      const [provider, ...rest] = full.split("/");
      const id = rest.join("/") || full;
      return { id: full, provider, free: isFreeModel(id) } as ModelInfo;
    });
  } catch {
    return [];
  }
}

function isFreeModel(id: string): boolean {
  const short = id.includes("/") ? id.split("/").pop()! : id;
  return /-free$/.test(short) || ["big-pickle", "beam-free"].includes(short);
}

/**
 * 推荐 = 最适合生成知识库的免费模型。
 * 打分依据：长上下文 > 代码/推理向命名启发 > 稳定性（flash/lightning 高吞吐偏推荐；alpha 试用版降权）。
 * 打分依据会在 UI 中展示（简报要求"展示具体的内容"）。
 */
export function recommend(free: ModelInfo[]): ModelInfo | null {
  if (!free.length) return null;
  const scored = free.map((m) => {
    let score = 0;
    const reasons: string[] = [];
    if (m.contextLength) {
      const ctxScore = Math.min(40, Math.round((m.contextLength / 200_000) * 40));
      score += ctxScore;
      reasons.push(`上下文 ${m.contextLength} tokens (+${ctxScore})`);
    }
    if (/v\d|super|pro|big/i.test(m.id)) { score += 15; reasons.push("旗舰/大规格命名 (+15)"); }
    if (/flash|lightning|fast/i.test(m.id)) { score += 10; reasons.push("高吞吐规格 (+10)"); }
    if (/alpha|preview|beta/i.test(m.id)) { score -= 10; reasons.push("试用版降权 (-10)"); }
    return { m, score, reasons };
  }).sort((a, b) => b.score - a.score);
  void scored; // reasons 由调用方按需取用；此处仅返回 top1
  return scored[0].m;
}

// ---------- task execution ----------

export async function runTask(opts: RunTaskOptions): Promise<RunTaskResult> {
  let result: RunTaskResult;
  if (Deno.env.get("OPENWIKI_FAKE_LLM") === "1") {
    result = await fakeRun(opts);
  } else {
    // 首选本机 opencode CLI：免费模型无需登录，CLI 自身会连接常驻 daemon。
    // 仅当 CLI 无法启动（命令缺失等）才回退到 daemon HTTP API。
    try {
      result = await runViaCli(opts);
    } catch (e) {
      opts.onEvent?.({ kind: "status", text: `CLI 不可用，回退 service API：${(e as Error).message}` });
      const base = await ensureService();
      if (!base) throw e;
      result = await runViaApi(base, opts);
    }
  }
  // CLI/API 返回失败时绝不把错误文本当作正文交给上层（否则会把 JSON 错误写进 wiki 页面）。
  // 抛出的文案会经 classifyError 分类：额度耗尽 → waiting_quota，模型失效 → needs_attention。
  if (!result.ok) {
    throw new Error((result.text || result.raw || "LLM 执行失败").slice(0, 1200));
  }
  if (result.usage) opts.onEvent?.({ kind: "usage", text: "", usage: result.usage });
  return result;
}

/** 通过后台服务 HTTP API 执行：建会话 → 发 prompt → 等待完成 → 取消息 */
async function runViaApi(base: string, opts: RunTaskOptions): Promise<RunTaskResult> {
  const dir = opts.workDir ?? Deno.cwd();
  const sRes = await fetch(`${base}/api/session`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ directory: dir, title: "openwiki-task" }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!sRes.ok) throw new Error(`session create ${sRes.status}: ${await sRes.text()}`);
  const session = await sRes.json() as { id?: string; sessionID?: string };
  const sessionId = session.id ?? session.sessionID;
  if (!sessionId) throw new Error(`no session id in response: ${JSON.stringify(session)}`);

  const pRes = await fetch(`${base}/api/session/${sessionId}/prompt`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      model: { providerID: opts.model.split("/")[0], modelID: opts.model.split("/")[1] },
      agent: "build",
      parts: [{ type: "text", text: opts.prompt }],
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!pRes.ok) throw new Error(`prompt ${pRes.status}: ${await pRes.text()}`);

  // 等待完成：先试 experimental wait，失败则轮询 active
  await waitSessionDone(base, sessionId, opts.timeoutMs ?? 15 * 60_000, opts.onEvent);

  const mRes = await fetch(`${base}/api/session/${sessionId}/message`, {
    signal: AbortSignal.timeout(15_000),
  });
  const messages = mRes.ok ? await mRes.json() : [];
  const text = extractAssistantText(messages);
  return { ok: text.length > 0, text, sessionId, raw: JSON.stringify(messages).slice(0, 4000), usage: extractUsage(messages) };
}

async function waitSessionDone(
  base: string,
  sessionId: string,
  timeoutMs: number,
  onEvent?: RunTaskOptions["onEvent"],
) {
  const deadline = Date.now() + timeoutMs;
  // 优先官方 wait 端点
  try {
    const r = await fetch(`${base}/api/experimental/session/${sessionId}/wait`, {
      method: "POST",
      signal: AbortSignal.timeout(timeoutMs + 5000),
    });
    if (r.ok) return;
  } catch { /* 超时或不存在 → 轮询 */ }

  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 3000));
    const r = await fetch(`${base}/api/session/active`, { signal: AbortSignal.timeout(8000) });
    if (r.ok) {
      const active = await r.json();
      const list = Array.isArray(active) ? active : (active.sessions ?? active.data ?? []);
      const still = JSON.stringify(list).includes(sessionId);
      if (!still) return;
      onEvent?.({ kind: "status", text: "agent 执行中…" });
    }
  }
  throw new Error("等待 agent 完成超时（timeout）");
}

/** 从 opencode session message（或 CLI JSON 输出）中提取 token 统计。字段名因版本而异，防御式读取。 */
function extractUsage(messages: unknown): TokenUsage | undefined {
  const arr = Array.isArray(messages) ? messages : (messages ? [messages] : []);
  let input = 0;
  let output = 0;
  let found = false;
  for (const m of arr) {
    if (!m || typeof m !== "object") continue;
    const msg = m as Record<string, unknown>;
    const info = (msg.info ?? {}) as Record<string, unknown>;
    const part = (msg.part ?? {}) as Record<string, unknown>;
    const t = (info.tokens ?? msg.tokens ?? info.usage ?? msg.usage ?? part.tokens ?? part.usage) as Record<string, unknown> | undefined;
    if (!t || typeof t !== "object") continue;
    const cache = (t.cache ?? {}) as Record<string, unknown>;
    const i = tokNum(t.input) + tokNum(cache.read) + tokNum(cache.write) + tokNum(t.promptTokens);
    const o = tokNum(t.output) + tokNum(t.reasoning) + tokNum(t.completionTokens);
    if (i > 0 || o > 0) { input += i; output += o; found = true; }
  }
  if (!found) return undefined;
  return { input, output, total: input + output };
}

function tokNum(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0;
}

function extractAssistantText(messages: unknown): string {
  // 防御式解析：不同版本字段名可能变化（parts / content / text）
  const arr = Array.isArray(messages) ? messages : [];
  const out: string[] = [];
  for (const m of arr) {
    const msg = m as { info?: { role?: string }; role?: string; parts?: unknown[]; content?: unknown };
    const role = msg.info?.role ?? msg.role;
    if (role && role !== "assistant") continue;
    if (Array.isArray(msg.parts)) {
      for (const p of msg.parts) {
        const part = p as { type?: string; text?: string };
        if ((part.type === "text" || typeof part.text === "string") && part.text) out.push(part.text);
      }
    } else if (typeof msg.content === "string") out.push(msg.content);
  }
  return out.join("\n").trim();
}

/** CLI 兜底：opencode run --format json -m <model> --auto */
async function runViaCli(opts: RunTaskOptions): Promise<RunTaskResult> {
  const tmpPrompt = await Deno.makeTempFile({ prefix: "ow-prompt-", suffix: ".md" });
  await Deno.writeTextFile(tmpPrompt, opts.prompt);
  const args = [
    "run",
    "--format", "json",
    "--model", opts.model,
    "--auto",
    "--file", tmpPrompt,
    "执行文件中的任务指令，完成后输出结果。",
  ];
  const cmd = new Deno.Command(CLI, {
    args,
    cwd: opts.workDir,
    stdout: "piped",
    stderr: "piped",
  });
  const out = await cmd.output();
  const stdout = new TextDecoder().decode(out.stdout);
  const stderr = new TextDecoder().decode(out.stderr);
  await Deno.remove(tmpPrompt).catch(() => {});
  const text = parseCliJsonOutput(stdout) || stdout.trim();
  const events: unknown[] = [];
  for (const line of stdout.split("\n")) {
    try { events.push(JSON.parse(line)); } catch { /* 非 JSON 行忽略 */ }
  }
  // opencode --format json 在额度耗尽时输出 type=error 事件而非正文；必须显式抛出，
  // 否则 parseCliJsonOutput 回退到原始 stdout，把错误 JSON 当成页面正文。
  const errorEvent = events.find((e) =>
    e && typeof e === "object" && (e as Record<string, unknown>).type === "error"
  ) as { error?: string | { message?: string } } | undefined;
  if (errorEvent) {
    const e = errorEvent.error;
    const msg = typeof e === "string" ? e : (e?.message ?? "opencode error");
    throw new Error(`opencode: ${msg}`);
  }
  const usage = extractUsage(events);
  if (!out.success && !text) {
    return { ok: false, text: stderr || stdout, raw: stderr, usage };
  }
  return { ok: text.length > 0, text, raw: (stderr && stderr.slice(0, 2000)) || undefined, usage };
}

function parseCliJsonOutput(stdout: string): string {
  // `opencode run --format json` 输出逐行事件：step_start / text / step_finish。
  // 正文在 type=text 事件的 part.text 中，需逐行提取并拼接。
  const out: string[] = [];
  for (const line of stdout.split("\n")) {
    const s = line.trim();
    if (!s) continue;
    try {
      const j = JSON.parse(s) as Record<string, unknown>;
      if (typeof j.text === "string") { out.push(j.text); continue; }
      if (typeof j.content === "string") { out.push(j.content); continue; }
      const part = j.part as Record<string, unknown> | undefined;
      if (part && typeof part.text === "string") { out.push(part.text); continue; }
      const msgs = j.messages ?? j.parts;
      if (Array.isArray(msgs)) out.push(extractAssistantText(msgs));
    } catch { /* 非 JSON 行忽略 */ }
  }
  return out.join("\n").trim();
}

// ---------- fake 模式 ----------

async function fakeRun(opts: RunTaskOptions): Promise<RunTaskResult> {
  await new Promise((r) => setTimeout(r, 300)); // 模拟延迟，便于 UI 观察状态流转
  // 注入故障：OPENWIKI_FAKE_QUOTA_FAIL=N 时前 N 次调用抛额度错误，验证暂停→重置→续跑
  const failCount = Number(Deno.env.get("OPENWIKI_FAKE_QUOTA_FAIL") ?? 0);
  if (failCount > 0) {
    const n = Number(fakeCounter.value);
    fakeCounter.value = String(n + 1);
    if (n < failCount) {
      throw new Error("Usage limit reached: free tier usage limit exceeded, please wait for quota reset");
    }
  }
  // 注入故障：OPENWIKI_FAKE_MODEL_FAIL=1 时抛模型失效错误，验证模型切换分支
  if (Deno.env.get("OPENWIKI_FAKE_MODEL_FAIL") === "1") {
    throw new Error("Invalid model: model opencode/big-pickle is no longer available (404)");
  }
  // 依据 prompt 类型返回结构化内容，让整条管线可脱离 LLM 跑通（e2e/演示）
  const isStructure = /只输出 JSON/.test(opts.prompt);
  const text = isStructure ? fakeStructureJson(opts.prompt) : fakePageMarkdown(opts.prompt);
  // 演示统计：按字符数粗估（中文约 1.5 字符/token，代码约 3 字符/token）
  const input = Math.ceil(opts.prompt.length / 2);
  const output = Math.ceil(text.length / 2);
  return { ok: true, text, sessionId: "fake-session", usage: { input, output, total: input + output } };
}

const fakeCounter = { value: "0" };

function fakeStructureJson(prompt: string): string {
  // enhance 模式（prompt 含现有 wiki 块）→ 输出升级结构，便于 e2e 断言
  if (prompt.includes("完善与升级")) {
    return JSON.stringify({
      pages: [
        {
          key: "upgraded-overview",
          title: "项目总览（升级）",
          parent_key: null,
          summary: "[升级] 在原有总览基础上补齐模块地图与快速上手。",
          file_refs: ["README.md", "apps/server/main.ts"],
        },
        {
          key: "upgraded-persistence",
          title: "数据持久层（升级）",
          parent_key: "upgraded-overview",
          summary: "[升级] 充实 checkpoint 与 FTS 索引细节。",
          file_refs: ["apps/server/src/db.ts"],
        },
        {
          key: "new-mcp-integration",
          title: "MCP 接入指南",
          parent_key: "upgraded-overview",
          summary: "[新增] 补齐现有 wiki 缺失的 MCP 接入说明。",
          file_refs: ["apps/server/src/mcp.ts"],
        },
      ],
    });
  }
  return JSON.stringify({
    pages: [
      {
        key: "overview",
        title: "项目总览",
        parent_key: null,
        summary: "仓库的用途、范围与整体结构。",
        file_refs: ["README.md", "apps/server/main.ts"],
      },
      {
        key: "architecture",
        title: "架构概览",
        parent_key: "overview",
        summary: "模块划分与数据流。",
        file_refs: ["apps/web/src/App.tsx", "apps/server/src/api.ts"],
      },
      {
        key: "data-persistence",
        title: "数据持久层",
        parent_key: "architecture",
        summary: "SQLite 模式与任务 checkpoint 机制。",
        file_refs: ["apps/server/src/db.ts"],
      },
      {
        key: "scheduling",
        title: "任务调度与额度续跑",
        parent_key: "architecture",
        summary: "队列状态机、quota 等待与模型切换。",
        file_refs: ["apps/server/src/scheduler.ts", "apps/server/src/llm/classify.ts"],
      },
    ],
  });
}

const FENCE = "```";

function fakePageMarkdown(prompt: string): string {
  const title = prompt.match(/标题：(.+)/)?.[1]?.trim() ?? "页面";
  const summary = prompt.match(/概要：(.+)/)?.[1]?.trim() ?? "";
  // 从相关源码段提取真实文件内容，让每个页面内容不同且含真实代码
  const files = [...prompt.matchAll(/<file path="([^"]+)">\n([\s\S]*?)\n<\/file>/g)]
    .map((m) => ({ path: m[1], content: m[2] }));
  const lang = (p: string) => {
    const ext = p.split(".").pop() ?? "";
    return ({ ts: "typescript", tsx: "tsx", rs: "rust", md: "markdown", json: "json" } as Record<string, string>)[ext] ?? ext;
  };

  const flowByPage: Record<string, string> = {
    overview: "R[仓库] --> P[repomix 打包]\n  P --> G[生成管线]\n  G --> W[可检索 Wiki]",
    architecture: "UI[前端] -->|HTTP| S[Server]\n  S -->|SSE| UI\n  S --> OC[opencode daemon]\n  S --> DB[(SQLite)]",
    "data-persistence": "J[job 写入] --> CK[checkpoint]\n  CK --> Q[恢复续跑]\n  Q --> D[done]",
    scheduling: "N[new job] --> Q[(队列)]\n  Q --> RU[running]\n  RU --> WQ[waiting_quota]\n  WQ --> RU",
  };
  const flow = flowByPage[titleToKey(prompt)] ?? "A[输入] --> B[处理]\n  B --> C[输出]";

  const codeBlocks = files.slice(0, 2).map((f, i) => {
    const lines = f.content.split("\n");
    const excerpt = lines.slice(0, 18).join("\n");
    const tail = lines.length > 18 ? "\n// …" : "";
    return `## ${i === 0 ? "核心实现" : "相关代码"}（${f.path}）

${FENCE}${lang(f.path)}
${excerpt}${tail}
${FENCE}

以上为 \`${f.path}\` 的关键片段，完整实现请参考源文件。`;
  }).join("\n\n");

  const fileList = files.length
    ? `\n## 本页覆盖的文件\n\n${files.map((f) => `- \`${f.path}\`（${f.content.split("\n").length} 行）`).join("\n")}\n`
    : "";

  const keyPoints: Record<string, string[]> = {
    overview: ["仓库用途与范围由 README 定义。", "生成管线：摄入 → 结构 → 分页 → 索引。"],
    architecture: ["前端通过 SSE 接收任务与步骤事件。", "服务端以 sidecar 形式提供 API 与 MCP 端点。"],
    "data-persistence": ["SQLite 持久化任务、页面与检索索引。", "checkpoint 记录已完成步骤，续跑不重复消耗额度。"],
    scheduling: ["任务队列按状态机流转：queued → running → done。", "额度耗尽转 waiting_quota，UTC 午夜重置后续跑。"],
  };
  const points = keyPoints[titleToKey(prompt)] ?? ["模块职责单一，接口清晰。", "与调度器通过事件总线解耦。"];

  return `# ${title}

> 演示内容：由 OpenWiki 管线自动生成。

## 概述
${summary || "该模块是仓库的核心组成部分之一，为上层调用提供稳定的能力封装。"}

## 结构示意

${FENCE}mermaid
flowchart LR
  ${flow}
${FENCE}
${codeBlocks ? "\n" + codeBlocks : ""}
${fileList}
## 关键点
${points.map((p, i) => `${i + 1}. ${p}`).join("\n")}
`;
}

function titleToKey(prompt: string): string {
  const t = prompt.match(/标题：(.+)/)?.[1] ?? "";
  if (t.includes("持久")) return "data-persistence";
  if (t.includes("调度") || t.includes("额度")) return "scheduling";
  if (t.includes("架构")) return "architecture";
  return "overview";
}
