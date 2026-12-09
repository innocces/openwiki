// 自研 MCP server（简报第 3 条）：streamable HTTP，无状态模式。
// 协议：JSON-RPC 2.0，支持 initialize / tools/list / tools/call。
// 暴露已生成 wiki 的检索与问答能力，供 Claude Code / opencode / 其他 MCP 客户端接入。
import { resolve, join } from "@std/path";
import { db } from "./db.ts";
import { searchRepo } from "./search.ts";
import { answerQuestion } from "./pipeline/llmtask.ts";

interface JsonRpcReq { jsonrpc?: string; id?: number | string; method?: string; params?: Record<string, unknown> }

export async function handleMcpPost(body: unknown): Promise<Response> {
  const req = body as JsonRpcReq;
  if (req.method === "initialize") {
    return jsonRpc(req.id, {
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "openwiki-mcp", version: "0.1.12" },
    });
  }
  if (req.method === "notifications/initialized") {
    return new Response(null, { status: 202 });
  }
  if (req.method === "tools/list") {
    return jsonRpc(req.id, {
      tools: [
        { name: "openwiki_list_wikis", description: "列出已生成 wiki 的仓库", inputSchema: { type: "object", properties: {} } },
        { name: "openwiki_search", description: "在指定仓库的 wiki 知识库中做全文/语义混合检索", inputSchema: { type: "object", properties: { repo: { type: "string", description: "仓库名或 id" }, query: { type: "string" } }, required: ["repo", "query"] } },
        { name: "openwiki_read_page", description: "读取指定仓库 wiki 的一个页面（Markdown）", inputSchema: { type: "object", properties: { repo: { type: "string" }, page_key: { type: "string" } }, required: ["repo", "page_key"] } },
        { name: "openwiki_ask", description: "对指定仓库提问，基于检索上下文由 LLM 回答", inputSchema: { type: "object", properties: { repo: { type: "string" }, question: { type: "string" } }, required: ["repo", "question"] } },
        { name: "openwiki_job_status", description: "查询 wiki 生成任务进度", inputSchema: { type: "object", properties: { repo: { type: "string" } }, required: ["repo"] } },
        { name: "openwiki_list_files", description: "列出仓库中的目录或文件（限制在仓库目录内）", inputSchema: { type: "object", properties: { repo: { type: "string" }, path: { type: "string", description: "仓库内相对路径，空为根目录" } }, required: ["repo"] } },
        { name: "openwiki_read_file", description: "读取仓库中的源码文件（UTF-8，可用 head/tail 限制行数）", inputSchema: { type: "object", properties: { repo: { type: "string" }, path: { type: "string" }, head: { type: "string" }, tail: { type: "string" } }, required: ["repo", "path"] } },
        { name: "openwiki_search_files", description: "按文件名搜索仓库中的文件（正则，大小写不敏感）", inputSchema: { type: "object", properties: { repo: { type: "string" }, pattern: { type: "string" } }, required: ["repo", "pattern"] } },
        { name: "openwiki_file_info", description: "查看仓库中文件或目录的元数据", inputSchema: { type: "object", properties: { repo: { type: "string" }, path: { type: "string" } }, required: ["repo", "path"] } },
      ],
    });
  }
  if (req.method === "tools/call") {
    const name = String(req.params?.name ?? "");
    const args = (req.params?.arguments ?? {}) as Record<string, string>;
    try {
      const text = await callTool(name, args);
      return jsonRpc(req.id, { content: [{ type: "text", text }], isError: false });
    } catch (e) {
      return jsonRpc(req.id, { content: [{ type: "text", text: String((e as Error).message) }], isError: true });
    }
  }
  return jsonRpc(req.id, null, -32601, "method not found");
}

async function callTool(name: string, args: Record<string, string>): Promise<string> {
  switch (name) {
    case "openwiki_list_wikis": {
      const rows = db().prepare("SELECT id, name, status FROM repo WHERE status='ready'").all() as { id: number; name: string }[];
      return rows.map((r) => `${r.id}\t${r.name}`).join("\n") || "（暂无已就绪的 wiki）";
    }
    case "openwiki_search": {
      const repo = resolveRepo(args.repo);
      const hits = await searchRepo(repo.id, args.query, 8);
      return hits.map((h) => `[${h.path}]\n${h.content}`).join("\n---\n") || "（无结果）";
    }
    case "openwiki_read_page": {
      const repo = resolveRepo(args.repo);
      const p = db().prepare("SELECT title, content_md FROM wiki_page WHERE repo_id=? AND page_key=?")
        .get(repo.id, args.page_key) as { title: string; content_md: string | null } | undefined;
      if (!p?.content_md) return `页面不存在或未生成：${args.page_key}`;
      return `# ${p.title}\n\n${p.content_md}`;
    }
    case "openwiki_ask": {
      const repo = resolveRepo(args.repo);
      const hits = await searchRepo(repo.id, args.question, 12);
      const ctx = hits.map((h) => `[${h.path}]\n${h.content}`).join("\n---\n");
      const model = db().prepare("SELECT value FROM setting WHERE key='recommended_model'").get() as { value: string } | undefined;
      if (!model?.value) return "（未配置可用模型）";
      return await answerQuestion(model.value, repo.name, args.question, ctx);
    }
    case "openwiki_job_status": {
      const repo = resolveRepo(args.repo);
      const jobs = db().prepare("SELECT id, status, progress_json, error FROM job WHERE repo_id=? ORDER BY id DESC LIMIT 5")
        .all(repo.id) as { id: number; status: string; progress_json: string; error: string | null }[];
      return jobs.map((j) => `job#${j.id} ${j.status} ${j.progress_json}${j.error ? ` err=${j.error}` : ""}`).join("\n") || "（无任务）";
    }
    case "openwiki_list_files": {
      const repo = resolveRepo(args.repo);
      const dir = await safePath(repo, args.path ?? "");
      const entries: string[] = [];
      for await (const e of Deno.readDir(dir)) {
        let size = "-";
        try {
          const s = await Deno.stat(join(dir, e.name));
          if (s.isFile) size = String(s.size);
        } catch { /* 忽略无法 stat 的条目 */ }
        entries.push(`${e.isDirectory ? "d" : "-"} ${size.padStart(9)}  ${e.name}`);
      }
      return entries.join("\n") || "（空目录）";
    }
    case "openwiki_read_file": {
      const repo = resolveRepo(args.repo);
      const path = await safePath(repo, args.path);
      const text = await Deno.readTextFile(path);
      const head = Number(args.head ?? 0);
      const tail = Number(args.tail ?? 0);
      if (head > 0) return text.split("\n").slice(0, head).join("\n");
      if (tail > 0) return text.split("\n").slice(-tail).join("\n");
      return text.length > 200_000 ? text.slice(0, 200_000) + "\n…（已截断）" : text;
    }
    case "openwiki_search_files": {
      const repo = resolveRepo(args.repo);
      const root = await safePath(repo, "");
      let re: RegExp;
      try { re = new RegExp(args.pattern, "i"); } catch { throw new Error(`无效正则：${args.pattern}`); }
      const out: string[] = [];
      const walk = async (dir: string, depth: number) => {
        if (depth > 8 || out.length >= 200) return;
        for await (const e of Deno.readDir(dir)) {
          if (e.name.startsWith(".") || e.name === "node_modules" || e.name === "target") continue;
          const full = join(dir, e.name);
          const rel = full.slice(root.length + 1);
          if (re.test(e.name)) out.push(`${e.isDirectory ? "d" : "-"} ${rel}`);
          if (e.isDirectory) await walk(full, depth + 1);
        }
      };
      await walk(root, 0);
      return out.join("\n") || "（无匹配）";
    }
    case "openwiki_file_info": {
      const repo = resolveRepo(args.repo);
      const path = await safePath(repo, args.path);
      const s = await Deno.stat(path);
      return `${path}\ntype=${s.isDirectory ? "directory" : s.isFile ? "file" : "other"}\nsize=${s.size ?? "-"}\nmtime=${s.mtime?.toISOString() ?? "-"}`;
    }
    default:
      throw new Error(`未知工具 ${name}`);
  }
}

/** 路径沙箱：只允许访问仓库本地目录内的文件，并解析 symlink 防止逃逸。 */
async function safePath(repo: { local_path: string | null }, rel: string): Promise<string> {
  if (!repo.local_path) throw new Error("该仓库为远程来源，没有可直接读取的本地路径");
  const root = resolve(repo.local_path);
  const full = resolve(root, rel || ".");
  const sep = Deno.build.os === "windows" ? "\\" : "/";
  const inRoot = (p: string) => p === root || p.startsWith(root + sep);
  if (!inRoot(full)) throw new Error("路径超出仓库目录");
  // symlink 逃逸防护：解析真实路径后再校验一次
  const realRoot = await Deno.realPath(root).catch(() => root);
  const realFull = await Deno.realPath(full).catch(() => full);
  if (realFull !== realRoot && !realFull.startsWith(realRoot + sep)) throw new Error("路径超出仓库目录（symlink）");
  return full;
}

function resolveRepo(ref: string): { id: number; name: string; local_path: string | null } {
  const byId = db().prepare("SELECT id, name, local_path FROM repo WHERE id=?").get(Number(ref));
  if (byId) return byId as { id: number; name: string; local_path: string | null };
  const byName = db().prepare("SELECT id, name, local_path FROM repo WHERE name=? ORDER BY id DESC LIMIT 1").get(ref);
  if (byName) return byName as { id: number; name: string; local_path: string | null };
  throw new Error(`仓库不存在：${ref}`);
}

function jsonRpc(id: unknown, result: unknown, code?: number, message?: string): Response {
  const body = code
    ? { jsonrpc: "2.0", id, error: { code, message } }
    : { jsonrpc: "2.0", id, result };
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json", "mcp-session-id": "stateless" },
  });
}
