// 测试点：MCP 文件工具 —— 列目录 / 读文件 / 搜索 / 路径沙箱。
import { assert } from "@std/assert";
import { startServer, createLocalRepo } from "./helpers.ts";

const FIXTURE = new URL("./fixtures/sample-repo", import.meta.url).pathname;

async function mcp(baseUrl: string, method: string, params?: Record<string, unknown>) {
  const r = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return await r.json() as { result?: { tools?: { name: string }[]; content?: { text: string }[]; isError?: boolean } };
}

async function call(baseUrl: string, name: string, args: Record<string, string>) {
  const d = await mcp(baseUrl, "tools/call", { name, arguments: args });
  return { text: d.result?.content?.[0]?.text ?? "", isError: d.result?.isError ?? false };
}

Deno.test("e2e: mcp.files — 文件工具可读仓库内容且阻止路径逃逸", async () => {
  const server = await startServer();
  try {
    await createLocalRepo(server.baseUrl, FIXTURE, { name: "files-repo" });

    const listed = await mcp(server.baseUrl, "tools/list");
    const names = (listed.result?.tools ?? []).map((x) => x.name);
    for (const tool of ["openwiki_list_files", "openwiki_read_file", "openwiki_search_files", "openwiki_file_info"]) {
      assert(names.includes(tool), `应注册 ${tool}`);
    }

    const files = await call(server.baseUrl, "openwiki_list_files", { repo: "files-repo" });
    assert(!files.isError && files.text.length > 0, `列出文件应成功: ${files.text}`);

    const found = await call(server.baseUrl, "openwiki_search_files", { repo: "files-repo", pattern: "\\.md$" });
    assert(!found.isError && found.text.includes(".md"), `搜索文件应命中 md: ${found.text}`);

    const info = await call(server.baseUrl, "openwiki_file_info", { repo: "files-repo", path: "README.md" });
    assert(!info.isError && info.text.includes("type=file"), `文件元数据应可读: ${info.text}`);

    // 路径逃逸必须被拒绝
    const escaped = await call(server.baseUrl, "openwiki_read_file", { repo: "files-repo", path: "../../etc/passwd" });
    assert(escaped.isError, "路径逃逸应被拒绝");
  } finally {
    await server.dispose();
  }
});
