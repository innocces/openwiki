// 测试点：MCP server（JSON-RPC 2.0 over streamable HTTP）。
import { assert } from "@std/assert";
import { startServer, createLocalRepo, getJob, getJobId, waitFor } from "./helpers.ts";

const FIXTURE = new URL("./fixtures/sample-repo", import.meta.url).pathname;

async function rpc(baseUrl: string, body: unknown) {
  const r = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json() as Record<string, unknown> };
}

Deno.test("e2e: mcp — initialize/tools/list/tools/call 全通", async () => {
  const server = await startServer();
  try {
    const repoId = await createLocalRepo(server.baseUrl, FIXTURE, { name: "mcp-test" });
    const jobId = await getJobId(server.baseUrl, repoId);
    await waitFor(async () => (await getJob(server.baseUrl, jobId)).status === "done", 60_000);

    const init = await rpc(server.baseUrl, {
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "0" } },
    });
    const result = init.json.result as { protocolVersion: string; serverInfo: { name: string } };
    assert(result.protocolVersion === "2025-06-18", "协议版本");
    assert(result.serverInfo.name === "openwiki-mcp", "server 名");

    const tools = await rpc(server.baseUrl, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    const names = ((tools.json.result as { tools: { name: string }[] }).tools).map((t) => t.name);
    for (const expected of ["openwiki_list_wikis", "openwiki_search", "openwiki_read_page", "openwiki_ask", "openwiki_job_status"]) {
      assert(names.includes(expected), `工具 ${expected} 存在`);
    }

    const call = await rpc(server.baseUrl, {
      jsonrpc: "2.0", id: 3, method: "tools/call",
      params: { name: "openwiki_search", arguments: { repo: String(repoId), query: "hello" } },
    });
    const content = ((call.json.result as { content: { text: string }[] }).content)[0].text;
    assert(content.includes("greet.ts"), "MCP 检索返回源码片段");

    const read = await rpc(server.baseUrl, {
      jsonrpc: "2.0", id: 4, method: "tools/call",
      params: { name: "openwiki_read_page", arguments: { repo: String(repoId), page_key: "overview" } },
    });
    const page = ((read.json.result as { content: { text: string }[] }).content)[0].text;
    assert(page.includes("# 项目总览"), "MCP 读页面返回 markdown");
  } finally {
    await server.dispose();
  }
});
