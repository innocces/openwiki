// HTTP API + SSE。所有 UI 交互都走这里；SSE 推送任务进度（简报第 10 条）。
import { join, resolve } from "@std/path";
import { DatabaseSync } from "node:sqlite";
import { cfg, db, touch } from "./db.ts";
import { subscribe, publish } from "./events.ts";
import { searchRepo, searchAll } from "./search.ts";
import { answerQuestion } from "./pipeline/llmtask.ts";
import { serviceStatus, listAllModels, listProviders } from "./llm/opencode.ts";
import { refreshModelsNow } from "./scheduler.ts";
import { detectTools, installTool, installedSummary } from "./setup.ts";
import { components, disclaimers, privacyNotices, noticesText, loadThirdPartyNotices } from "./licenses.ts";
import { handleMcpPost } from "./mcp.ts";
import { tick, start as schedulerStart, syncRepos } from "./scheduler.ts";
import { getSetting, setSetting } from "./db.ts";
import { MASK, seal } from "./crypto.ts";
import { pickLang } from "./i18n.ts";
import {
  getBotConfig, getBotConfigPublic, getGitHostConfig, getGitHostConfigPublic,
  setBotConfig, setGitHostConfig, type BotConfig, type GitHostConfig,
} from "./bots/config.ts";
import { parseDingTalk, parseFeishu } from "./bots/adapters.ts";
import { handleBotMessage, confirmFix } from "./bots/handler.ts";
import { getSession, listSessions, updateSession } from "./bots/session.ts";
import { detectHost } from "./git/host.ts";
import { register as registerRelay } from "./bots/relay.ts";
import { commitsForFiles, repoSignature } from "./git/context.ts";
import { detectAgentTools, probeAgentTool } from "./agent/tools.ts";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "tauri.localhost"]);

/** 仅允许本地/桌面 webview 跨源访问，阻止任意网页读取本机 API（含 DB 导出）。 */
function isAllowedOrigin(origin: string | null): boolean {
  if (!origin) return true;
  try {
    const u = new URL(origin);
    return LOOPBACK_HOSTS.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** 仅绑定本机时拒绝 DNS rebinding（Host 指向外部域名）。 */
function isAllowedHost(req: Request): boolean {
  const bind = Deno.env.get("OPENWIKI_HOST") ?? "127.0.0.1";
  if (bind !== "127.0.0.1" && bind !== "localhost" && bind !== "::1") return true;
  const host = (req.headers.get("host") ?? "").toLowerCase();
  const hostname = host.startsWith("[") ? host.slice(1, host.indexOf("]")) : host.split(":")[0];
  return !hostname || LOOPBACK_HOSTS.has(hostname);
}

export async function handle(req: Request): Promise<Response> {
  const origin = req.headers.get("origin");
  if (!isAllowedHost(req) || !isAllowedOrigin(origin)) {
    return json({ error: "forbidden origin" }, 403);
  }
  const res = await handleInner(req);
  return withCors(res, origin);
}

async function handleInner(req: Request): Promise<Response> {
  // CORS：桌面 webview（tauri://localhost）跨源访问 sidecar 必需
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: corsHeaders(req.headers.get("origin")),
    });
  }

  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method;

  try {
    // ---------- SSE ----------
    if (path === "/api/events") {
      let cleanup: (() => void) | null = null;
      const stream = new ReadableStream({
        start(controller) {
          const enc = new TextEncoder();
          const send = (ev: unknown) => controller.enqueue(enc.encode(`data: ${JSON.stringify(ev)}\n\n`));
          send({ type: "hello" });
          const unsub = subscribe(send);
          const hb = setInterval(() => {
            try { controller.enqueue(enc.encode(": hb\n\n")); } catch { clearInterval(hb); }
          }, 15_000);
          cleanup = () => { unsub(); clearInterval(hb); };
        },
        cancel() {
          cleanup?.();
        },
      });
      return new Response(stream, {
        headers: {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
          connection: "keep-alive",
          ...corsHeaders(req.headers.get("origin")),
        },
      });
    }

    // ---------- MCP（简报第 3 条） ----------
    if (path === "/mcp" && method === "POST") {
      return withCors(await handleMcpPost(await req.json()));
    }
    if (path === "/mcp" && method === "GET") {
      return json({ ok: true, hint: "MCP server 为 streamable HTTP，POST JSON-RPC 2.0 到 /mcp" });
    }

    // ---------- info / setup ----------
    if (path === "/api/info" && method === "GET") {
      const oc = await serviceStatus();
      return json({
        app: "openwiki-server", "version": "0.1.50",
        opencode: oc,
        quotaNote: "免费额度每日 00:00 UTC 重置（以实测错误为准）",
      });
    }
    if (path === "/api/setup/status" && method === "GET") {
      const tools = await detectTools(pickLang(req));
      return json({ tools, installed: installedSummary() });
    }
    if (path === "/api/setup/install" && method === "POST") {
      const { tool, useMirror } = await req.json() as { tool: string; useMirror?: boolean };
      const result = await installTool(tool, !!useMirror);
      return json(result);
    }

    // ---------- 概览仪表盘 ----------
    if (path === "/api/dashboard" && method === "GET") {
      const one = (sql: string, args: unknown[] = []) =>
        (db().prepare(sql).get(...args) as { n: number } | undefined)?.n ?? 0;
      const recentJobs = db().prepare(`
        SELECT j.id, j.repo_id, j.status, j.kind, j.enhance, j.created_at, r.name AS repo_name
        FROM job j LEFT JOIN repo r ON r.id=j.repo_id ORDER BY j.id DESC LIMIT 6
      `).all();
      const recentSessions = db().prepare(`
        SELECT id, repo_id, question, state, pr_url, created_at FROM bot_session ORDER BY id DESC LIMIT 5
      `).all();
      const byStatus = db().prepare("SELECT status, COUNT(*) AS n FROM job GROUP BY status").all();
      return json({
        repos: one("SELECT COUNT(*) AS n FROM repo"),
        ready: one("SELECT COUNT(*) AS n FROM repo WHERE status='ready'"),
        pages: one("SELECT COUNT(*) AS n FROM wiki_page WHERE status='done'"),
        chunks: one("SELECT COUNT(*) AS n FROM chunk"),
        jobs: one("SELECT COUNT(*) AS n FROM job"),
        sessions: one("SELECT COUNT(*) AS n FROM bot_session"),
        prs: one("SELECT COUNT(*) AS n FROM bot_session WHERE state='pr_created'"),
        byStatus,
        recentJobs,
        recentSessions,
      });
    }

    // ---------- models（简报第 9 条） ----------
    if (path === "/api/models" && method === "GET") {
      const { models, recommended } = await refreshModelsNow();
      return json({ models, recommended });
    }
    if (path === "/api/agent-tools" && method === "GET") {
      return json({ tools: detectAgentTools() });
    }
    const agentProbe = path.match(/^\/api\/repos\/(\d+)\/agent-tools\/test$/);
    if (agentProbe && method === "POST") {
      const id = Number(agentProbe[1]);
      const body = await req.json().catch(() => ({})) as Record<string, unknown>;
      const cfg = (body.config ?? body) as Parameters<typeof probeAgentTool>[0];
      return json(await probeAgentTool(cfg));
    }
    if (path === "/api/models/all" && method === "GET") {
      const [models, providers] = await Promise.all([listAllModels(), listProviders()]);
      return json({ models, providers });
    }

    // ---------- repos ----------
    if (path === "/api/repos" && method === "GET") {
      const rows = db().prepare("SELECT * FROM repo ORDER BY id DESC").all();
      return json({ repos: rows });
    }
    if (path === "/api/repos" && method === "POST") {
      const body = await req.json() as {
        name: string; sourceType: "local" | "remote"; localPath?: string; remoteUrl?: string;
        model?: string; alwaysRecommended?: boolean; enhanceExisting?: boolean;
      };
      if (!body.name) return json({ error: "name 必填" }, 400);
      if (body.sourceType === "local" && !body.localPath) return json({ error: "localPath 必填" }, 400);
      if (body.sourceType === "remote" && !body.remoteUrl) return json({ error: "remoteUrl 必填" }, 400);

      const rec = getSetting("recommended_model") || null;
      const model = body.model || rec;
      if (!model) return json({ error: "无可用推荐模型，请先在模型页选择或稍后重试" }, 400);

      const res = db().prepare(
        "INSERT INTO repo(name, source_type, source_url, local_path) VALUES(?,?,?,?)",
      ).run(body.name, body.sourceType, body.remoteUrl ?? null, body.localPath ?? null);
      const repoId = Number(res.lastInsertRowid);
      db().prepare("INSERT INTO job(repo_id, kind, model, always_recommended, enhance) VALUES(?,?,?,?,?)")
        .run(repoId, "wiki", model, body.alwaysRecommended ? 1 : 0, body.enhanceExisting ? 1 : 0);
      db().prepare("UPDATE repo SET status='generating' WHERE id=?").run(repoId);
      publish({ type: "repo:update", repoId, status: "generating" });
      schedulerStart(); // 幂等，确保调度器活着
      tick();
      return json({ repoId, jobId: db().prepare("SELECT id FROM job WHERE repo_id=? ORDER BY id DESC LIMIT 1").get(repoId), model }, 201);
    }
    const repoMatch = path.match(/^\/api\/repos\/(\d+)$/);
    if (repoMatch && method === "GET") {
      const repo = db().prepare("SELECT * FROM repo WHERE id=?").get(Number(repoMatch[1]));
      if (!repo) return json({ error: "not found" }, 404);
      const pages = db().prepare("SELECT page_key, title, title_en, parent_key, order_idx, summary, summary_en, status FROM wiki_page WHERE repo_id=? ORDER BY order_idx")
        .all(Number(repoMatch[1]));
      const jobs = db().prepare("SELECT * FROM job WHERE repo_id=? ORDER BY id DESC").all(Number(repoMatch[1]));
      return json({ repo, pages, jobs });
    }
    if (repoMatch && method === "PATCH") {
      const id = Number(repoMatch[1]);
      const body = await req.json().catch(() => ({})) as { locked?: boolean; name?: string; autoSync?: boolean };
      const sets: string[] = [];
      const vals: (string | number)[] = [];
      if (typeof body.locked === "boolean") { sets.push("locked=?"); vals.push(body.locked ? 1 : 0); }
      if (typeof body.name === "string" && body.name.trim()) { sets.push("name=?"); vals.push(body.name.trim()); }
      if (typeof body.autoSync === "boolean") { sets.push("auto_sync=?"); vals.push(body.autoSync ? 1 : 0); }
      if (!sets.length) return json({ error: "无可更新字段" }, 400);
      vals.push(id);
      db().prepare(`UPDATE repo SET ${sets.join(",")} WHERE id=?`).run(...vals);
      publish({ type: "repo:update", repoId: id, status: "updated" });
      return json({ ok: true });
    }
    const settingsMatch = path.match(/^\/api\/repos\/(\d+)\/settings$/);
    if (settingsMatch) {
      const id = Number(settingsMatch[1]);
      if (method === "GET") {
        const r = db().prepare(`
          SELECT model, hard_rules, bot_config, agent_tools, baseline_branch,
                 git_head, git_branch, git_sync_state, content_sig, trigger_hash, trigger_message,
                 auto_sync, last_generated_at FROM repo WHERE id=?
        `).get(id) as Record<string, unknown> | undefined;
        if (!r) return json({ error: "not found" }, 404);
        return json({
          model: r.model ?? "",
          hardRules: parseJsonArray(r.hard_rules),
          botConfig: parseJsonObject(r.bot_config),
          agentTools: parseJsonObject(r.agent_tools),
          baselineBranch: r.baseline_branch ?? "",
          git: {
            head: r.git_head, branch: r.git_branch, state: r.git_sync_state,
            sig: r.content_sig, triggerHash: r.trigger_hash, triggerMessage: r.trigger_message,
            autoSync: r.auto_sync, lastGeneratedAt: r.last_generated_at,
          },
        });
      }
      if (method === "PATCH") {
        const b = await req.json() as {
          model?: string; hardRules?: string[]; botConfig?: Record<string, unknown>;
          agentTools?: Record<string, unknown>; baselineBranch?: string;
        };
        const sets: string[] = [];
        const vals: unknown[] = [];
        if (typeof b.model === "string") { sets.push("model=?"); vals.push(b.model || null); }
        if (Array.isArray(b.hardRules)) { sets.push("hard_rules=?"); vals.push(JSON.stringify(b.hardRules)); }
        if (b.botConfig && typeof b.botConfig === "object") { sets.push("bot_config=?"); vals.push(JSON.stringify(b.botConfig)); }
        if (b.agentTools && typeof b.agentTools === "object") { sets.push("agent_tools=?"); vals.push(JSON.stringify(b.agentTools)); }
        if (typeof b.baselineBranch === "string") { sets.push("baseline_branch=?"); vals.push(b.baselineBranch || null); }
        if (!sets.length) return json({ error: "无可更新字段" }, 400);
        vals.push(id);
        db().prepare(`UPDATE repo SET ${sets.join(",")} WHERE id=?`).run(...vals);
        publish({ type: "repo:update", repoId: id, status: "updated" });
        return json({ ok: true });
      }
    }
    const commitMatch = path.match(/^\/api\/repos\/(\d+)\/commits$/);
    if (commitMatch && method === "GET") {
      const id = Number(commitMatch[1]);
      const repo = db().prepare("SELECT local_path, trigger_hash FROM repo WHERE id=?").get(id) as
        | { local_path: string | null; trigger_hash: string | null }
        | undefined;
      if (!repo) return json({ error: "not found" }, 404);
      const commits = repo.local_path ? commitsForFiles(id, []) : [];
      return json({ commits, triggerHash: repo.trigger_hash ?? "" });
    }
    if (path === "/api/repos/check-updates" && method === "POST") {
      await syncRepos();
      return json({ ok: true, jobs: db().prepare("SELECT id FROM job WHERE status='queued' ORDER BY id DESC LIMIT 10").all() });
    }
    const baselineMatch = path.match(/^\/api\/repos\/(\d+)\/sync-baseline$/);
    if (baselineMatch && method === "POST") {
      const id = Number(baselineMatch[1]);
      const repo = db().prepare("SELECT local_path FROM repo WHERE id=?").get(id) as
        | { local_path: string | null }
        | undefined;
      if (!repo) return json({ error: "not found" }, 404);
      const { head, branch, sig } = repo.local_path
        ? repoSignature(repo.local_path)
        : { head: "", branch: "", sig: "" };
      db().prepare("UPDATE repo SET git_head=?, git_branch=?, content_sig=?, git_sync_state='ok' WHERE id=?")
        .run(head, branch, sig, id);
      publish({ type: "repo:update", repoId: id, status: "updated" });
      return json({ ok: true, head, branch });
    }
    if (repoMatch && method === "DELETE") {
      const id = Number(repoMatch[1]);
      const row = db().prepare("SELECT locked FROM repo WHERE id=?").get(id) as { locked: number } | undefined;
      if (row?.locked) return json({ error: "知识库已锁定，请先解锁后再删除" }, 409);
      // 先清关联数据（外键约束），再删仓库
      db().prepare(
        "DELETE FROM job_step WHERE job_id IN (SELECT id FROM job WHERE repo_id=?)",
      ).run(id);
      db().prepare("DELETE FROM job WHERE repo_id=?").run(id);
      db().prepare(
        "DELETE FROM chunk_embedding WHERE chunk_id IN (SELECT id FROM chunk WHERE repo_id=?)",
      ).run(id);
      db().prepare("DELETE FROM chunk_fts WHERE rowid IN (SELECT id FROM chunk WHERE repo_id=?)").run(id);
      db().prepare("DELETE FROM chunk WHERE repo_id=?").run(id);
      db().prepare("DELETE FROM wiki_page WHERE repo_id=?").run(id);
      db().prepare("DELETE FROM repo WHERE id=?").run(id);
      return json({ ok: true });
    }

    // ---------- 导出完整 SQLite 数据库（外部工具可直接打开） ----------
    if (path === "/api/export-db" && method === "GET") {
      const dir = join(cfg().dataDir, "exports");
      await Deno.mkdir(dir, { recursive: true });
      const filename = `openwiki-${new Date().toISOString().replace(/[:.]/g, "-")}.db`;
      const out = join(dir, filename);
      // VACUUM INTO 不接受已存在的目标文件
      try { await Deno.remove(out); } catch { /* 首次导出 */ }
      // VACUUM INTO 生成一致、无 WAL 依赖的独立副本；
      // 某些 deno run 环境限制 VACUUM INTO 目标必须在 cwd 下，此时回退到 checkpoint + 文件复制
      const src = new DatabaseSync(db().filePath, { readOnly: true });
      try {
        try {
          src.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`);
        } catch {
          src.close();
          db().exec("PRAGMA wal_checkpoint(TRUNCATE)");
          try { await Deno.remove(out); } catch { /* 尚无目标文件 */ }
          await Deno.copyFile(db().filePath, out);
        }
      } finally {
        try { src.close(); } catch { /* 已在回退分支关闭 */ }
      }
      const bytes = (await Deno.stat(out)).size;
      if (url.searchParams.get("raw") === "1") {
        return new Response(await Deno.readFile(out), {
          headers: {
            "content-type": "application/octet-stream",
            "content-disposition": `attachment; filename="${filename}"`,
          },
        });
      }
      return json({ path: out, filename, bytes });
    }

    // ---------- export whole wiki as one Markdown file ----------
    const exportMatch = path.match(/^\/api\/repos\/(\d+)\/export\.md$/);
    if (exportMatch && method === "GET") {
      const repoId = Number(exportMatch[1]);
      const repo = db().prepare("SELECT name FROM repo WHERE id=?").get(repoId) as { name: string } | undefined;
      if (!repo) return json({ error: "not found" }, 404);
      const cols = url.searchParams.get("lang") === "en"
        ? "COALESCE(title_en, title) AS title, COALESCE(content_md_en, content_md) AS content_md"
        : "title, content_md";
      const pages = db().prepare(
        `SELECT ${cols} FROM wiki_page WHERE repo_id=? AND status='done' ORDER BY order_idx`,
      ).all(repoId) as { title: string; content_md: string | null }[];
      const md = `# ${repo.name} · Wiki\n\n` + pages.map((p) => `## ${p.title}\n\n${p.content_md ?? ""}`).join("\n\n---\n\n");
      const safeName = repo.name.replace(/[^\w\u4e00-\u9fa5-]/g, "_");
      // 返回 JSON 而非裸文件，桌面端可复用统一的 ow_fetch IPC 通道下载
      return json({ markdown: md, filename: `${safeName}-wiki.md` });
    }

    // ---------- 读取仓库内源码文件（供 Wiki 正文引用跳转预览） ----------
    const fileMatch = path.match(/^\/api\/repos\/(\d+)\/file$/);
    if (fileMatch && method === "GET") {
      const repoId = Number(fileMatch[1]);
      const rel = url.searchParams.get("path") ?? "";
      const repo = db().prepare("SELECT local_path FROM repo WHERE id=?").get(repoId) as { local_path: string | null } | undefined;
      if (!repo?.local_path) return json({ error: "该仓库没有本地路径" }, 400);
      const root = resolve(repo.local_path);
      const full = resolve(root, rel);
      const sep = Deno.build.os === "windows" ? "\\" : "/";
      if (full !== root && !full.startsWith(root + sep)) return json({ error: "路径超出仓库目录" }, 403);
      try {
        const content = await Deno.readTextFile(full);
        return json({ path: rel, content: content.length > 200_000 ? content.slice(0, 200_000) + "\n…（已截断）" : content });
      } catch {
        return json({ error: "文件不存在或无法读取" }, 404);
      }
    }

    // ---------- 整库导出为单文件 HTML（可离线分享） ----------
    const htmlExport = path.match(/^\/api\/repos\/(\d+)\/export\.html$/);
    if (htmlExport && method === "GET") {
      const repoId = Number(htmlExport[1]);
      const repo = db().prepare("SELECT name FROM repo WHERE id=?").get(repoId) as { name: string } | undefined;
      if (!repo) return json({ error: "not found" }, 404);
      const lang = url.searchParams.get("lang") === "en" ? "en" : "zh";
      const pages = db().prepare(`
        SELECT ${lang === "en" ? "COALESCE(title_en,title) AS title, COALESCE(content_md_en,content_md) AS content_md" : "title, content_md"}
        FROM wiki_page WHERE repo_id=? AND status='done' ORDER BY order_idx
      `).all(repoId) as { title: string; content_md: string | null }[];
      // 轻量 Markdown → HTML（标题/代码块/列表/链接），足够离线阅读
      const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const md2html = (md: string) => esc(md)
        .replace(/```(\w*)\n([\s\S]*?)```/g, (_m, l, c) => `<pre><code class="lang-${l}">${c}</code></pre>`)
        .replace(/^### (.+)$/gm, "<h3>$1</h3>")
        .replace(/^## (.+)$/gm, "<h2>$1</h2>")
        .replace(/^# (.+)$/gm, "<h1>$1</h1>")
        .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')
        .replace(/^\- (.+)$/gm, "<li>$1</li>");
      const toc = pages.map((p, i) => `<a href="#p${i}">${esc(p.title)}</a>`).join(" · ");
      const body = pages.map((p, i) => `<section id="p${i}"><h2>${esc(p.title)}</h2>${md2html(p.content_md ?? "")}</section>`).join("<hr>");
      const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(repo.name)} Wiki</title>
<style>body{max-width:860px;margin:2rem auto;padding:0 1rem;color:#1f2328;background:#fff;font:15px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
h1,h2,h3{line-height:1.3}a{color:#0969da}nav{padding:1rem;background:#f6f8fa;border-radius:8px;margin-bottom:2rem}
pre{background:#f6f8fa;padding:1rem;overflow:auto;border-radius:6px}code{font-family:ui-monospace,monospace}hr{border:0;border-top:1px solid #d0d7de;margin:2rem 0}</style></head>
<body><h1>${esc(repo.name)}</h1><nav><strong>目录</strong><br>${toc}</nav>${body}<footer><hr>由 OpenWiki 生成 · ${new Date().toISOString().slice(0, 10)}</footer></body></html>`;
      return json({ html, filename: `${repo.name.replace(/[^\w\u4e00-\u9fa5-]/g, "_")}-wiki.html` });
    }

    // ---------- 由 wiki 页面生成演示大纲（无需 LLM，纯本地解析） ----------
    const slidesMatch = path.match(/^\/api\/repos\/(\d+)\/slides$/);
    if (slidesMatch && method === "GET") {
      const repoId = Number(slidesMatch[1]);
      const lang = url.searchParams.get("lang") === "en" ? "en" : "zh";
      const pages = db().prepare(`
        SELECT ${lang === "en" ? "COALESCE(title_en,title) AS title, COALESCE(content_md_en,content_md) AS content_md" : "title, content_md"}
        FROM wiki_page WHERE repo_id=? AND status='done' ORDER BY order_idx
      `).all(repoId) as { title: string; content_md: string | null }[];
      const clean = (s: string) => s.replace(/[`*_]/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").trim();
      const slides = pages.filter((p) => p.content_md?.trim()).map((p) => {
        const lines = (p.content_md ?? "").split("\n");
        const bullets: string[] = [];
        let heading = "";
        let buffer: string[] = [];
        const flush = () => {
          const text = clean(buffer.join(" "));
          if (heading && text.length > 12) bullets.push(`${heading}：${text.slice(0, 90)}`);
          else if (!heading && text.length > 12) bullets.push(text.slice(0, 90));
          buffer = [];
        };
        let inCode = false;
        for (const line of lines) {
          const t = line.trim();
          if (t.startsWith("```")) { inCode = !inCode; flush(); continue; }
          if (inCode) continue;
          const m = /^#{2,4}\s+(.+)$/.exec(t);
          if (m) { flush(); heading = clean(m[1]); continue; }
          if (!t || /^(#|---|\||>|flowchart|graph\s|sequenceDiagram|erDiagram)/i.test(t) || t.includes("-->")) continue;
          if (/^\s*[-*]\s+/.test(t)) { buffer.push(t.replace(/^\s*[-*]\s+/, "")); continue; }
          buffer.push(t);
          if (buffer.join(" ").length > 140) flush();
        }
        flush();
        const seen = new Set<string>();
        const unique = bullets.filter((b) => !seen.has(b) && seen.add(b)).slice(0, 4);
        // 没有小标题时，用页面首段作为概要
        if (unique.length === 0) {
          const intro = clean(lines.filter((l) => l.trim() && !/^#|^```/.test(l.trim())).slice(0, 3).join(" "));
          unique.push(intro.slice(0, 100) || p.title);
        }
        return { title: p.title, bullets: unique };
      });
      return json({ slides });
    }

    // ---------- pages ----------
    const pageMatch = path.match(/^\/api\/repos\/(\d+)\/pages\/(.+)$/);
    if (pageMatch && method === "GET") {
      const p = db().prepare("SELECT * FROM wiki_page WHERE repo_id=? AND page_key=?")
        .get(Number(pageMatch[1]), decodeURIComponent(pageMatch[2])) as Record<string, unknown> | undefined;
      if (!p) return json({ error: "not found" }, 404);
      // 双语：英文存在且请求 en 时切换到英文版本，否则回退中文
      const lang = url.searchParams.get("lang");
      if (lang === "en") {
        return json({
          page: {
            ...p,
            title: p.title_en || p.title,
            summary: p.summary_en || p.summary,
            content_md: p.content_md_en || p.content_md,
          },
        });
      }
      return json({ page: p });
    }

    // ---------- search / qa（简报第 4 条） ----------
    if (path === "/api/search" && method === "GET") {
      const repoId = Number(url.searchParams.get("repoId"));
      const q = url.searchParams.get("q") ?? "";
      if (!repoId || !q.trim()) return json({ error: "repoId 与 q 必填" }, 400);
      const hits = await searchRepo(repoId, q, 20);
      return json({ hits: hits.map((h) => ({ path: h.path, content: h.content.slice(0, 800), score: h.score })) });
    }
    if (path === "/api/search/all" && method === "GET") {
      const q = url.searchParams.get("q") ?? "";
      if (!q.trim()) return json({ hits: [] });
      const hits = await searchAll(q, 20);
      return json({ hits: hits.map((h) => ({
        path: h.path, content: h.content.slice(0, 800), score: h.score,
        repoId: h.repoId, repoName: h.repoName,
      })) });
    }
    if (path === "/api/qa/stream" && method === "POST") {
      const { repoId, question, model, lang, deep } = await req.json() as {
        repoId: number; question: string; model?: string; lang?: "zh" | "en"; hardRules?: string[]; deep?: boolean;
      };
      if (repoId === undefined || repoId === null || repoId < 0 || !question?.trim()) {
        return json({ error: "repoId 与 question 必填" }, 400);
      }
      const allRepos = repoId === 0;
      const repo = allRepos ? { name: "全部知识库" } :
        (db().prepare("SELECT name FROM repo WHERE id=?").get(repoId) as { name: string } | undefined);
      if (!repo) return json({ error: "repo not found" }, 404);
      const enc = new TextEncoder();
      const send = (e: unknown) => enc.encode(JSON.stringify(e) + "\n");
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          try {
            controller.enqueue(send({ type: "stage", key: "retrieve", text: "检索知识库…" }));
            const hits = allRepos ? await searchAll(question, 12) : await searchRepo(repoId, question, 12);
            controller.enqueue(send({
              type: "hits",
              hits: hits.map((h) => ({
                path: h.path, score: h.score, preview: h.content.slice(0, 240), repoName: h.repoName,
              })),
            }));
            controller.enqueue(send({ type: "stage", key: "thinking", text: "模型分析中…" }));
            const m = model || (!allRepos ? repoModel(repoId) : "") || getSetting("recommended_model") || "";
            if (!m) throw new Error("无可用模型");
            const label = (h: { path: string; repoName?: string }) =>
              `[${allRepos && h.repoName ? `${h.repoName}/` : ""}${h.path}]`;
            const answer = await answerQuestion(m, repo.name, question,
              hits.map((h) => `${label(h)}\n${h.content}`).join("\n---\n"),
              lang === "en" ? "en" : "zh",
              (e) => {
                if (e.kind === "status" && e.text) controller.enqueue(send({ type: "thought", text: e.text }));
              },
              allRepos ? [] : await qaHardRules(repoId), Boolean(deep));
            controller.enqueue(send({
              type: "answer", answer,
              sources: hits.map((h) => `${allRepos && h.repoName ? `${h.repoName}/` : ""}${h.path}`),
            }));
          } catch (e) {
            controller.enqueue(send({ type: "error", text: (e as Error).message }));
          } finally {
            controller.close();
          }
        },
      });
      return new Response(stream, {
        headers: {
          "content-type": "application/x-ndjson; charset=utf-8",
          "cache-control": "no-store",
          "access-control-allow-origin": "*",
        },
      });
    }
    if (path === "/api/qa" && method === "POST") {
      const { repoId, question, model, lang, deep } = await req.json() as {
        repoId: number; question: string; model?: string; lang?: "zh" | "en"; deep?: boolean;
      };
      if (!repoId || !question?.trim()) return json({ error: "repoId 与 question 必填" }, 400);
      const repo = db().prepare("SELECT name FROM repo WHERE id=?").get(repoId) as { name: string } | undefined;
      if (!repo) return json({ error: "repo not found" }, 404);
      const hits = await searchRepo(repoId, question, 12);
      const ctx = hits.map((h) => `[${h.path}]\n${h.content}`).join("\n---\n");
      const m = model || repoModel(repoId) || getSetting("recommended_model") || "";
      if (!m) return json({ error: "无可用模型" }, 400);
      const answer = await answerQuestion(m, repo.name, question, ctx, lang === "en" ? "en" : "zh", undefined, await qaHardRules(repoId), Boolean(deep));
      return json({ answer, sources: hits.map((h) => h.path) });
    }

    // ---------- jobs ----------
    if (path === "/api/jobs" && method === "GET") {
      const rows = db().prepare("SELECT * FROM job ORDER BY id DESC").all();
      return json({ jobs: rows });
    }
    const jobMatch = path.match(/^\/api\/jobs\/(\d+)/);
    if (jobMatch) {
      const jobId = Number(jobMatch[1]);
      if (method === "GET" && !path.includes("/steps")) {
        const job = db().prepare("SELECT * FROM job WHERE id=?").get(jobId);
        const steps = db().prepare("SELECT id, seq, kind, title, status, error, input FROM job_step WHERE job_id=? ORDER BY seq").all(jobId);
        return json({ job, steps });
      }
      if (path.endsWith("/retry") && method === "POST") {
        const j = db().prepare("SELECT repo_id FROM job WHERE id=?").get(jobId) as { repo_id: number } | undefined;
        const locked = j
          ? (db().prepare("SELECT locked FROM repo WHERE id=?").get(j.repo_id) as { locked: number } | undefined)
          : undefined;
        if (locked?.locked) return json({ error: "知识库已锁定，请先解锁后再重新生成" }, 409);
        const body = await req.json().catch(() => ({})) as { model?: string };
        if (body.model) touch("job", jobId, { model: body.model });
        const steps = db().prepare("SELECT id, status FROM job_step WHERE job_id=? AND kind='page'").all(jobId) as { id: number; status: string }[];
        // 用户手动重试：未完成页面步骤保留断点，失败步骤重置
        db().prepare("UPDATE job_step SET status='pending' WHERE job_id=? AND status IN ('error','waiting_quota','model_expired')").run(jobId);
        touch("job", jobId, { status: "queued", error: null, resume_at: null });
        publish({ type: "job:update", jobId, status: "queued", progress: {} });
        tick();
        return json({ ok: true, pages: steps.length });
      }
      if (path.endsWith("/cancel") && method === "POST") {
        const j = db().prepare("SELECT repo_id, status FROM job WHERE id=?").get(jobId) as
          | { repo_id: number; status: string }
          | undefined;
        db().prepare("UPDATE job_step SET status='cancelled' WHERE job_id=? AND status IN ('pending','running','waiting_quota')").run(jobId);
        touch("job", jobId, { status: "cancelled" });
        if (j && j.status !== "done" && j.status !== "cancelled") {
          const busy = db().prepare(
            "SELECT id FROM job WHERE repo_id=? AND id!=? AND status IN ('queued','running','waiting_quota') LIMIT 1",
          ).get(j.repo_id, jobId);
          if (!busy) {
            // 用户主动取消：确认当前基线，避免自动增量反复重排；同时解除 generating 状态
            db().prepare(`
              UPDATE repo SET status='ready',
                content_sig=COALESCE(pending_sig, content_sig),
                git_head=COALESCE(pending_head, git_head),
                pending_sig=NULL, pending_head=NULL, git_sync_state='ok'
              WHERE id=?
            `).run(j.repo_id);
            publish({ type: "repo:update", repoId: j.repo_id, status: "ready" });
          }
        }
        publish({ type: "job:update", jobId, status: "cancelled", progress: {} });
        return json({ ok: true });
      }
    }

    // ---------- bot 协作：配置 / 会话 / webhook ----------
    if (path === "/api/settings/bots") {
      if (method === "GET") return json(await getBotConfigPublic());
      if (method === "POST") {
        const body = await req.json() as Partial<BotConfig>;
        const current = await getBotConfig();
        const next: BotConfig = {
          bots: Array.isArray(body.bots) ? body.bots : current.bots,
          bindings: Array.isArray(body.bindings) ? body.bindings : current.bindings,
          dingtalk: { ...current.dingtalk, ...(body.dingtalk ?? {}) },
          feishu: { ...current.feishu, ...(body.feishu ?? {}) },
          style: body.style === "concise" ? "concise" : "professional",
          hardRules: Array.isArray(body.hardRules) ? body.hardRules : current.hardRules,
          relay: { ...current.relay, ...(body.relay ?? {}) },
        };
        await setBotConfig(next);
        return json(await getBotConfigPublic());
      }
    }
    if (path === "/api/settings/bots/relay/register" && method === "POST") {
      return json(await registerRelay());
    }
    if (path === "/api/settings/git") {
      if (method === "GET") return json({ config: await getGitHostConfigPublic() });
      if (method === "POST") {
        const body = await req.json() as GitHostConfig;
        if (!body.provider || !body.token) return json({ error: "provider 与 token 必填" }, 400);
        await setGitHostConfig({ ...body, detected: undefined });
        return json({ ok: true });
      }
    }
    if (path === "/api/settings/git/detect" && method === "POST") {
      const cfg = await getGitHostConfig();
      if (!cfg) return json({ error: "尚未配置 Git 托管" }, 400);
      try {
        const detected = await detectHost(cfg);
        await setGitHostConfig({ ...cfg, detected });
        return json({ detected });
      } catch (e) {
        return json({ error: (e as Error).message }, 502);
      }
    }

    const sessionMatch = path.match(/^\/api\/bot-sessions\/(\d+)(?:\/(confirm|stop))?$/);
    if (sessionMatch) {
      const id = Number(sessionMatch[1]);
      const action = sessionMatch[2];
      if (!action && method === "GET") {
        const s = getSession(id);
        return s ? json({ session: s }) : json({ error: "not found" }, 404);
      }
      if (action === "confirm" && method === "POST") {
        const { option } = await req.json().catch(() => ({})) as { option?: number };
        const s = getSession(id);
        if (!s) return json({ error: "not found" }, 404);
        const r = await confirmFix(id, Number(option ?? s.chosen_option ?? 1));
        return json(r, r.ok ? 200 : 400);
      }
      if (action === "stop" && method === "POST") {
        updateSession(id, { state: "stopped" });
        return json({ ok: true });
      }
    }
    if (path === "/api/bot-sessions" && method === "GET") {
      const repoId = Number(url.searchParams.get("repoId") ?? 0);
      return json({ sessions: listSessions(repoId || undefined) });
    }

    const webhookMatch = path.match(/^\/api\/bots\/(dingtalk|feishu)\/webhook$/);
    if (webhookMatch && method === "POST") {
      const raw = await req.text();
      const cfg = await getBotConfig();
      if (webhookMatch[1] === "dingtalk") {
        if (!cfg.dingtalk.enabled) return json({ error: "钉钉未启用" }, 404);
        const msg = await parseDingTalk(raw, url, cfg);
        if (!msg) return json({ error: "invalid signature" }, 401);
        void handleBotMessage(msg).catch((e) => console.error("[bot] dingtalk 处理失败", (e as Error).stack));
        return json({ ok: true });
      }
      if (!cfg.feishu.enabled) return json({ error: "飞书未启用" }, 404);
      const parsed = await parseFeishu(raw, req.headers, cfg);
      if (parsed.challenge) return json({ challenge: parsed.challenge });
      if (!parsed.message) return json({ ok: true });
      void handleBotMessage(parsed.message).catch((e) => console.error("[bot] feishu 处理失败", (e as Error).stack));
      return json({ ok: true });
    }

    // ---------- settings ----------
    if (path === "/api/settings/embedding" && method === "POST") {
      const { baseUrl, apiKey, model } = await req.json() as Record<string, string>;
      if (!baseUrl || !apiKey || !model) return json({ error: "baseUrl/apiKey/model 必填" }, 400);
      setSetting("embedding", JSON.stringify({ baseUrl, apiKey: MASK, apiKeyEnc: await seal(apiKey), model }));
      return json({ ok: true, apiKey: MASK });
    }
    if (path === "/api/settings/embedding" && method === "DELETE") {
      db().prepare("DELETE FROM setting WHERE key='embedding'").run();
      return json({ ok: true });
    }

    // ---------- licenses（简报第 5 条，按请求语言返回文案） ----------
    if (path === "/api/licenses" && method === "GET") {
      const lang = pickLang(req);
      const thirdParty = await loadThirdPartyNotices();
      return json({
        components: components(lang),
        disclaimers: disclaimers(lang),
        privacyNotices: privacyNotices(lang),
        noticesText: noticesText(lang),
        thirdParty,
      });
    }

    return json({ error: `no route: ${method} ${path}` }, 404);
  } catch (e) {
    console.error("[api]", (e as Error).stack);
    return withCors(json({ error: String((e as Error).message) }, 500));
  }
}

function corsHeaders(origin: string | null = null): Record<string, string> {
  return {
    ...(origin && isAllowedOrigin(origin) ? { "Access-Control-Allow-Origin": origin } : {}),
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "content-type,authorization,accept-language,x-openwiki-lang",
  };
}

function withCors(res: Response, origin: string | null = null): Response {
  for (const [k, v] of Object.entries(corsHeaders(origin))) res.headers.set(k, v);
  return res;
}

function repoModel(repoId: number): string {
  const r = db().prepare("SELECT model FROM repo WHERE id=?").get(repoId) as { model: string | null } | undefined;
  return r?.model ?? "";
}
async function qaHardRules(repoId: number): Promise<string[]> {
  const r = db().prepare("SELECT hard_rules FROM repo WHERE id=?").get(repoId) as { hard_rules: string | null } | undefined;
  const local = parseJsonArray(r?.hard_rules);
  const global = (await getBotConfig()).hardRules;
  return [...global, ...local];
}

function parseJsonArray(v: unknown): string[] {
  try { const a = JSON.parse(String(v ?? "[]")); return Array.isArray(a) ? a.map(String) : []; }
  catch { return []; }
}
function parseJsonObject(v: unknown): Record<string, unknown> {
  try { const o = JSON.parse(String(v ?? "{}")); return o && typeof o === "object" && !Array.isArray(o) ? o as Record<string, unknown> : {}; }
  catch { return {}; }
}

function json(data: unknown, status = 200): Response {
  return withCors(new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  }));
}
