// 本地 Agent 工具接入：探测已安装的 CLI，支持通过 CLI / opencode service / 自定义 daemon 代理执行。
// 知识库可单独配置使用的工具；凭据由各 CLI 自己管理，我们不读取密钥。
export interface AgentToolConfig {
  enabled: boolean;
  tool: "opencode" | "claude" | "codex" | "pi" | "custom";
  mode: "cli" | "service" | "daemon";
  endpoint?: string;
  command?: string;
}

export interface AgentToolStatus {
  id: string;
  name: string;
  installed: boolean;
  path?: string;
  version?: string;
  protocols: string[];
}

const CATALOG: { id: AgentToolConfig["tool"]; name: string; bin: string; protocols: string[] }[] = [
  { id: "opencode", name: "OpenCode", bin: "opencode", protocols: ["cli", "service", "acp"] },
  { id: "claude", name: "Claude Code", bin: "claude", protocols: ["cli", "service"] },
  { id: "codex", name: "Codex", bin: "codex", protocols: ["cli", "daemon"] },
  { id: "pi", name: "Pi", bin: "pi", protocols: ["cli", "rpc"] },
];

export function detectAgentTools(): AgentToolStatus[] {
  return CATALOG.map((t) => {
    try {
      const p = new Deno.Command("which", { args: [t.bin], stdout: "piped", stderr: "null" }).outputSync();
      const path = p.success ? new TextDecoder().decode(p.stdout).trim() : "";
      let version = "";
      if (path) {
        try {
          const v = new Deno.Command(t.bin, { args: ["--version"], stdout: "piped", stderr: "null" }).outputSync();
          version = v.success ? new TextDecoder().decode(v.stdout).trim().split("\n")[0].slice(0, 80) : "";
        } catch { /* ignore */ }
      }
      return { id: t.id, name: t.name, installed: !!path, path: path || undefined, version: version || undefined, protocols: t.protocols };
    } catch {
      return { id: t.id, name: t.name, installed: false, protocols: t.protocols };
    }
  });
}

const DEFAULT_COMMANDS: Record<string, string> = {
  opencode: "opencode run --format json --model {model} --auto '{prompt}'",
  claude: "claude -p --output-format json '{prompt}'",
  codex: "codex exec --json '{prompt}'",
  pi: "pi -p '{prompt}'",
  custom: "{command}",
};

/** 用配置的工具跑一个探针任务，验证可用的调用形式 */
export async function probeAgentTool(cfg: AgentToolConfig, prompt = "Reply with exactly: OK"): Promise<{ ok: boolean; output: string }> {
  if (!cfg.enabled) return { ok: false, output: "工具未启用" };
  if (cfg.mode === "service" || cfg.mode === "daemon") {
    if (!cfg.endpoint) return { ok: false, output: "service/daemon 模式需要填写 endpoint" };
    try {
      const r = await fetch(cfg.endpoint.replace(/\/$/, "") + "/health", { signal: AbortSignal.timeout(8000) });
      return { ok: r.ok, output: `HTTP ${r.status} ${(await r.text()).slice(0, 300)}` };
    } catch (e) {
      return { ok: false, output: (e as Error).message };
    }
  }
  const template = cfg.command || DEFAULT_COMMANDS[cfg.tool] || DEFAULT_COMMANDS.custom;
  const cmd = template.replace("{prompt}", prompt.replace(/'/g, "'\\''"));
  const parts = cmd.match(/(?:[^\s']+|'[^']*')+/g)?.map((s) => s.replace(/^'|'$/g, "")) ?? [];
  if (!parts.length) return { ok: false, output: "命令为空" };
  try {
    const out = await new Deno.Command(parts[0], {
      args: parts.slice(1),
      stdout: "piped",
      stderr: "piped",
    }).output();
    const text = new TextDecoder().decode(out.stdout) || new TextDecoder().decode(out.stderr);
    return { ok: out.success, output: text.slice(0, 4000) };
  } catch (e) {
    return { ok: false, output: (e as Error).message };
  }
}
