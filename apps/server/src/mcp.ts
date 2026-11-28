// 自研 MCP server（简报第 3 条）：streamable HTTP，无状态模式。
// 协议：JSON-RPC 2.0，支持 initialize / tools/list / tools/call。
// 暴露已生成 wiki 的检索与问答能力，供 Claude Code / opencode / 其他 MCP 客户端接入。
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
      serverInfo: { name: "openwiki-mcp", version: "0.1.0" },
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
      const rows = db().prepare("SELECT id, name, status FROM repo WHERE status='ready'").all();
      return rows.map((r) => `${(r as { id: number; name: string }).id}\t${(r as { name: string }).name}`).join("\n") || "（暂无已就绪的 wiki）";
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
    default:
      throw new Error(`未知工具 ${name}`);
  }
}

function resolveRepo(ref: string): { id: number; name: string } {
  const byId = db().prepare("SELECT id, name FROM repo WHERE id=?").get(Number(ref));
  if (byId) return byId as { id: number; name: string };
  const byName = db().prepare("SELECT id, name FROM repo WHERE name=? ORDER BY id DESC LIMIT 1").get(ref);
  if (byName) return byName as { id: number; name: string };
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
