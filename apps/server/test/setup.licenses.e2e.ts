// 测试点：setup 环境检测 + 法律/许可页数据。
import { assert } from "@std/assert";
import { startServer } from "./helpers.ts";

Deno.test("e2e: setup — 工具检测报告 deno/git/opencode 状态与原因说明", async () => {
  const server = await startServer();
  try {
    const r = await fetch(`${server.baseUrl}/api/setup/status`);
    const d = await r.json() as { tools: { tool: string; ok: boolean; why: string }[] };
    const names = d.tools.map((t) => t.tool);
    for (const t of ["deno", "git", "opencode"]) assert(names.includes(t), `检测项 ${t}`);
    assert(d.tools.every((t) => t.why.length > 5), "每项都有用途说明（简报第 1 条）");
    // 本机 git 必装
    assert(d.tools.find((t) => t.tool === "git")!.ok, "git 在测试机上应已安装");
  } finally {
    await server.dispose();
  }
});

Deno.test("e2e: licenses — 组件清单、免责、隐私提示齐全", async () => {
  const server = await startServer();
  try {
    const r = await fetch(`${server.baseUrl}/api/licenses`);
    const d = await r.json() as {
      components: { component: string; license: string }[];
      disclaimers: string[];
      privacyNotices: Record<string, string>;
    };
    assert(d.components.some((c) => c.component === "repomix"), "repomix 许可条目");
    assert(d.components.some((c) => c.component === "opencode"), "opencode 许可条目");
    assert(d.disclaimers.length >= 3, "免责声明（简报第 5 条）");
    assert("beam-free" in d.privacyNotices, "免费模型隐私提示");
  } finally {
    await server.dispose();
  }
});
