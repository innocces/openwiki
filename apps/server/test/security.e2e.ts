// 测试点：本机 API 的来源隔离与加密密钥保护（防止任意网页读取 DB 导出/明文 secret）。
import { assert, assertEquals } from "@std/assert";
import { startServer } from "./helpers.ts";

Deno.test("e2e: security — 拒绝外部 Origin/Host，桌面 webview 允许且回显 Origin", async () => {
  const server = await startServer();
  try {
    const evilOrigin = await fetch(`${server.baseUrl}/api/export-db?raw=1`, {
      headers: { origin: "https://evil.example" },
    });
    assertEquals(evilOrigin.status, 403, "外部网页来源应被拒绝");

    // fetch 不允许伪造 Host，使用原始 TCP 请求验证 DNS rebinding 防护
    const u = new URL(server.baseUrl);
    const conn = await Deno.connect({ hostname: u.hostname, port: Number(u.port) });
    try {
      await conn.write(new TextEncoder().encode(
        "GET /api/info HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n",
      ));
      const buf = new Uint8Array(4096);
      const n = await conn.read(buf);
      const head = new TextDecoder().decode(buf.subarray(0, n ?? 0));
      assert(head.startsWith("HTTP/1.1 403"), `外部 Host 应返回 403，实际：${head.split("\r\n")[0]}`);
    } finally {
      conn.close();
    }

    const tauri = await fetch(`${server.baseUrl}/api/info`, {
      headers: { origin: "tauri://localhost" },
    });
    assert(tauri.ok, "桌面 webview 来源应允许");
    assertEquals(tauri.headers.get("access-control-allow-origin"), "tauri://localhost");
    assertEquals(tauri.headers.get("access-control-allow-origin") !== "*", true, "绝不通配符放行");
  } finally {
    await server.dispose();
  }
});

Deno.test("e2e: security — embedding apiKey 加密落库，导出 DB 不含明文", async () => {
  const server = await startServer();
  try {
    const secret = "sk-ow-secret-do-not-leak-987654";
    const r = await fetch(`${server.baseUrl}/api/settings/embedding`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ baseUrl: "https://api.example.com/v1", apiKey: secret, model: "text-embedding-3-small" }),
    });
    assert(r.ok, `设置应成功：${r.status}`);

    const raw = await fetch(`${server.baseUrl}/api/export-db?raw=1`);
    assert(raw.ok, `导出应成功：${raw.status}`);
    const bytes = new Uint8Array(await raw.arrayBuffer());
    const text = new TextDecoder("latin1").decode(bytes);
    assert(!text.includes(secret), "SQLite 副本不得包含明文 embedding apiKey");
    assert(text.includes("apiKeyEnc"), "应保存加密字段");
  } finally {
    await server.dispose();
  }
});
