// Git 托管适配：GitHub / GitLab（含自部署），自动探测版本并兼容较老的 API。
import type { GitHostConfig } from "../bots/config.ts";

export interface CreatePrResult { url: string; branch: string; number?: number }

function b64(s: string): string {
  // TextEncoder → base64（Deno 无 Buffer 时在 node 兼容层可用 btoa）
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

async function apiFetch(url: string, token: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("authorization", `Bearer ${token}`);
  headers.set("accept", "application/json");
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  return fetch(url, { ...init, headers, signal: AbortSignal.timeout(20_000) });
}

/** 探测托管平台版本，缓存回配置 */
export async function detectHost(cfg: GitHostConfig): Promise<NonNullable<GitHostConfig["detected"]>> {
  if (cfg.detected) return cfg.detected;
  if (cfg.provider === "gitlab") {
    const base = (cfg.baseUrl ?? "https://gitlab.com").replace(/\/$/, "");
    const r = await apiFetch(`${base}/api/v4/version`, cfg.token);
    if (!r.ok) throw new Error(`GitLab 版本探测失败：${r.status}`);
    const v = await r.json() as { version?: string };
    const version = v.version ?? "unknown";
    const major = Number(version.split(".")[0]) || 0;
    return {
      version,
      apiBase: `${base}/api/v4`,
      compatible: major >= 11,
      note: major < 13 ? "老版本 GitLab：文件 API 使用 file_path 参数" : undefined,
    };
  }
  const isEnterprise = Boolean(cfg.baseUrl);
  const base = (cfg.baseUrl ?? "https://github.com").replace(/\/$/, "");
  const api = isEnterprise ? `${base}/api/v3` : "https://api.github.com";
  const r = await apiFetch(api, cfg.token);
  if (!r.ok) throw new Error(`GitHub 版本探测失败：${r.status}`);
  const version = r.headers.get("x-github-enterprise-version") ?? "github.com";
  return { version, apiBase: api, compatible: true };
}

function repoCoord(cfg: GitHostConfig, repoId: number) {
  const c = cfg.repos[String(repoId)];
  if (!c) throw new Error("未配置该知识库对应的远端仓库");
  if (cfg.provider === "github") {
    if (!c.owner || !c.repo) throw new Error("GitHub 配置缺少 owner/repo");
    return { name: `${c.owner}/${c.repo}`, idPath: `${c.owner}%2F${c.repo}` };
  }
  const project = c.projectId ?? (c.path ? encodeURIComponent(c.path) : "");
  if (!project) throw new Error("GitLab 配置缺少 projectId 或 path");
  return { name: c.path ?? project, idPath: project };
}

/** 基于用户确认的方案创建 PR / MR（只提交一个文件的最小改动） */
export async function createPullRequest(opts: {
  cfg: GitHostConfig;
  repoId: number;
  branchSuffix: string;
  path: string;
  content: string;
  title: string;
  description: string;
}): Promise<CreatePrResult> {
  const { cfg, repoId } = opts;
  const detected = await detectHost(cfg);
  if (!detected.compatible) throw new Error(`托管平台版本过低：${detected.version}`);
  const coord = repoCoord(cfg, repoId);
  const branch = `openwiki/${String(opts.branchSuffix).replace(/[^a-zA-Z0-9-_]/g, "-").slice(0, 40) || "fix"}`;

  if (cfg.provider === "github") {
    const { apiBase } = detected;
    const repoRes = await apiFetch(`${apiBase}/repos/${coord.name}`, cfg.token);
    if (!repoRes.ok) throw new Error(`读取仓库失败：${repoRes.status}`);
    const repo = await repoRes.json() as { default_branch?: string };
    const base = cfg.baseBranch || repo.default_branch || "main";
    const refRes = await apiFetch(`${apiBase}/repos/${coord.name}/git/ref/heads/${base}`, cfg.token);
    if (!refRes.ok) throw new Error(`读取基准分支失败：${refRes.status}`);
    const ref = await refRes.json() as { object?: { sha?: string } };
    const sha = ref.object?.sha;
    if (!sha) throw new Error("基准分支缺少 sha");
    const cr = await apiFetch(`${apiBase}/repos/${coord.name}/git/refs`, cfg.token, {
      method: "POST",
      body: JSON.stringify({ ref: `refs/heads/${branch}`, sha }),
    });
    if (!cr.ok && cr.status !== 422) throw new Error(`创建分支失败：${cr.status}`);
    let fileSha: string | undefined;
    const old = await apiFetch(`${apiBase}/repos/${coord.name}/contents/${opts.path}?ref=${base}`, cfg.token);
    if (old.ok) fileSha = ((await old.json()) as { sha?: string }).sha;
    const put = await apiFetch(`${apiBase}/repos/${coord.name}/contents/${opts.path}`, cfg.token, {
      method: "PUT",
      body: JSON.stringify({
        message: opts.title,
        content: b64(opts.content),
        branch,
        ...(fileSha ? { sha: fileSha } : {}),
      }),
    });
    if (!put.ok) throw new Error(`提交文件失败：${put.status}`);
    const pr = await apiFetch(`${apiBase}/repos/${coord.name}/pulls`, cfg.token, {
      method: "POST",
      body: JSON.stringify({
        title: opts.title,
        head: branch,
        base,
        body: opts.description + "\n\n> 由 OpenWiki 基于知识库问答生成，请人工复核后合并。",
      }),
    });
    if (!pr.ok) throw new Error(`创建 PR 失败：${pr.status}: ${(await pr.text()).slice(0, 200)}`);
    const j = await pr.json() as { html_url: string; number: number };
    return { url: j.html_url, branch, number: j.number };
  }

  // GitLab
  const { apiBase } = detected;
  const proj = await apiFetch(`${apiBase}/projects/${coord.idPath}`, cfg.token);
  if (!proj.ok) throw new Error(`读取 GitLab 项目失败：${proj.status}`);
  const p = await proj.json() as { default_branch?: string };
  const base = cfg.baseBranch || p.default_branch || "main";
  const br = await apiFetch(`${apiBase}/projects/${coord.idPath}/repository/branches`, cfg.token, {
    method: "POST",
    body: JSON.stringify({ branch, ref: base }),
  });
  if (!br.ok && br.status !== 409) throw new Error(`创建分支失败：${br.status}`);
  const filePath = encodeURIComponent(opts.path);
  let fileOk: number;
  if (detected.version.startsWith("11") || detected.version.startsWith("12")) {
    // 老版本：file_path 放在 body 中
    fileOk = (await apiFetch(`${apiBase}/projects/${coord.idPath}/repository/files`, cfg.token, {
      method: "POST",
      body: JSON.stringify({
        file_path: opts.path, branch, content: opts.content, encoding: "text", commit_message: opts.title,
      }),
    })).status;
  } else {
    const existing = await apiFetch(
      `${apiBase}/projects/${coord.idPath}/repository/files/${filePath}?ref=${base}`,
      cfg.token,
    );
    fileOk = (await apiFetch(`${apiBase}/projects/${coord.idPath}/repository/files/${filePath}`, cfg.token, {
      method: existing.ok ? "PUT" : "POST",
      body: JSON.stringify({
        file_path: opts.path, branch, content: opts.content, encoding: "text", commit_message: opts.title,
        ...(existing.ok ? { last_commit_id: ((await existing.json()) as { last_commit_id?: string }).last_commit_id } : {}),
      }),
    })).status;
  }
  if (fileOk >= 400) throw new Error(`提交文件失败：${fileOk}`);
  const mr = await apiFetch(`${apiBase}/projects/${coord.idPath}/merge_requests`, cfg.token, {
    method: "POST",
    body: JSON.stringify({
      source_branch: branch,
      target_branch: base,
      title: opts.title,
      description: opts.description + "\n\n> 由 OpenWiki 基于知识库问答生成，请人工复核后合并。",
    }),
  });
  if (!mr.ok) throw new Error(`创建 MR 失败：${mr.status}: ${(await mr.text()).slice(0, 200)}`);
  const j = await mr.json() as { web_url: string; iid: number };
  return { url: j.web_url, branch, number: j.iid };
}
