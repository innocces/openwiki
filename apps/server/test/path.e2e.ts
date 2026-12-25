// 测试点：从launchd/Finder 启动（PATH 极简）时仍能发现用户目录下的 opencode CLI。
import { assert } from "@std/assert";
import { join } from "@std/path";

Deno.test("e2e: path — 极简 PATH 下桌面 sidecar 仍能探测到 opencode", async () => {
  const found = await new Deno.Command("sh", {
    args: ["-c", "command -v opencode"],
    stdout: "null",
    stderr: "null",
  }).output();
  if (!found.success) return; // 未安装 opencode 的环境跳过

  const dataDir = await Deno.makeTempDir({ prefix: "ow-path-" });
  const entry = join(import.meta.dirname ?? ".", "..", "main.ts");
  const proc = new Deno.Command(Deno.execPath(), {
    args: ["run", "-A", entry],
    env: {
      ...Deno.env.toObject(),
      PATH: "/usr/bin:/bin",
      OPENWIKI_DATA_DIR: dataDir,
      OPENWIKI_FAKE_LLM: "1",
      OPENWIKI_MODEL_POLL_MS: String(24 * 60 * 60 * 1000),
    },
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  try {
    const reader = proc.stdout.getReader();
    const dec = new TextDecoder();
    let buf = "";
    const deadline = Date.now() + 30_000;
    let baseUrl = "";
    while (Date.now() < deadline) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const m = buf.match(/listening on (http:\/\/\S+)/);
      if (m) { baseUrl = m[1]; break; }
    }
    assert(baseUrl, "server 启动超时");
    const r = await fetch(`${baseUrl}/api/info`);
    const d = await r.json() as { opencode: { ok: boolean } };
    assert(d.opencode.ok, "极简 PATH 下应仍能发现 opencode CLI");
  } finally {
    proc.kill("SIGTERM");
    await proc.status;
    await Deno.remove(dataDir, { recursive: true }).catch(() => {});
  }
});
