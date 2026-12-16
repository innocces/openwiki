// 环境检测与引导安装（简报第 1 条 + 用户补充：deno 缺失则自动安装，最后汇总安装内容）。
// 原则：只装 deno（我们自身依赖）自动执行；git/opencode 给一键命令但默认征求用户；
// 所有下载源提供官方/国内镜像选项；安装结果记录，供"本次安装了什么"汇总。
// 文案按请求语言返回（src/i18n.ts）。
import { SETUP_STRINGS, type Lang } from "./i18n.ts";

export interface ToolStatus {
  tool: "deno" | "git" | "opencode" | "claude" | "codex" | "pi";
  name: string;
  required: boolean;
  ok: boolean;
  version?: string;
  path?: string;
  why: string;
  installCmd?: string;
}

const INSTALLERS: Record<string, { official: { script: string; note: string }; mirror: { script: string; note: string } }> = {
  deno: {
    official: {
      script: `curl -fsSL https://deno.land/install.sh | sh -s -- -y`,
      note: "官方安装脚本（dl.deno.land / GitHub Releases）",
    },
    mirror: {
      script: `curl -fsSL https://ghfast.top/https://raw.githubusercontent.com/denoland/deno_install/main/install.sh | sh -s -- -y`,
      note: "经国内代理加速 GitHub 下载（ghfast.top）",
    },
  },
  opencode: {
    official: {
      script: `curl -fsSL https://opencode.ai/install | bash`,
      note: "官方安装脚本（GitHub Releases）",
    },
    mirror: {
      script: `curl -fsSL https://ghfast.top/https://raw.githubusercontent.com/sst/opencode/main/install | bash`,
      note: "经国内代理加速（ghfast.top）",
    },
  },
  git: {
    official: {
      script: `echo "Please install git via your system package manager: brew install git (macOS) / winget install Git.Git (Windows) / apt install git (Linux)"`,
      note: "git 通常已随系统/开发工具提供，未自动安装",
    },
    mirror: {
      script: `echo "China mirror: https://mirrors.tuna.tsinghua.edu.cn/github-release/git/git/"`,
      note: "清华镜像下载",
    },
  },
};

export async function detectTools(lang: Lang = "zh"): Promise<ToolStatus[]> {
  const s = SETUP_STRINGS[lang] ?? SETUP_STRINGS.zh;
  const deno = await detectOne("deno", ["--version"], /(\d+\.\d+\.\d+)/);
  const git = await detectOne("git", ["--version"], /(\d+\.\d+\.\d+)/);
  const opencode = await detectOne("opencode", ["--version"], /(\d+\.\d+\.\d+)/);
  const optional = ["claude", "codex", "pi"] as const;
  const optionalResults = await Promise.all(
    optional.map((t) => detectOne(t, ["--version"], /(\d+\.\d+\.\d+)/)),
  );
  return [
    {
      tool: "deno", name: s.deno.name, required: false, // 桌面版以内嵌 sidecar 运行，不要求用户装
      ...deno,
      why: s.deno.why,
      installCmd: "curl -fsSL https://deno.land/install.sh | sh",
    },
    {
      tool: "git", name: s.git.name, required: true, ...git,
      why: s.git.why,
      installCmd: "brew install git / winget install Git.Git",
    },
    {
      tool: "opencode", name: s.opencode.name, required: true, ...opencode,
      why: s.opencode.why,
      installCmd: "curl -fsSL https://opencode.ai/install | bash",
    },
    ...optional.map((t, i) => ({
      tool: t,
      name: (s[t] ?? { name: t }).name,
      required: false,
      ...optionalResults[i],
      why: (s[t] ?? { why: "可选 Agent 工具" }).why,
    })),
  ];
}

interface DetectResult { ok: boolean; version?: string; path?: string }

async function detectOne(cmd: string, args: string[], verRe: RegExp): Promise<DetectResult> {
  try {
    const p = new Deno.Command(cmd, { args, stdout: "piped", stderr: "piped" });
    const out = await p.output();
    const text = decodeOut(out);
    const m = text.match(verRe);
    const path = await new Deno.Command("sh", {
      args: ["-c", `command -v ${cmd}`], stdout: "piped", stderr: "null",
    }).output();
    const pathText = new TextDecoder().decode(path.stdout).trim();
    return { ok: out.success, version: m?.[1], path: pathText || undefined };
  } catch {
    return { ok: false };
  }
}

function decodeOut(out: { stdout: Uint8Array; stderr: Uint8Array }): string {
  return new TextDecoder().decode(out.stdout) + new TextDecoder().decode(out.stderr);
}

export interface InstallOutcome {
  tool: string;
  ok: boolean;
  via: "official" | "mirror";
  detail: string;
}

const installedThisSession: InstallOutcome[] = [];

export function installedSummary(): InstallOutcome[] {
  return [...installedThisSession];
}

/** 执行安装（deno 按用户要求可自动执行；opencode/git 由 UI 明确触发） */
export async function installTool(tool: string, useMirror: boolean): Promise<InstallOutcome> {
  const conf = INSTALLERS[tool];
  if (!conf) return { tool, ok: false, via: "official", detail: "unknown tool" };
  const chosen = useMirror ? conf.mirror : conf.official;
  try {
    const env = Deno.env.toObject();
    delete env.DENO_INSTALL;
    const p = new Deno.Command("sh", {
      args: ["-c", chosen.script],
      stdout: "piped",
      stderr: "piped",
      env,
    });
    const out = await p.output();
    const detail = decodeOut(out).slice(-2000);
    const ok = out.success;
    const result: InstallOutcome = { tool, ok, via: useMirror ? "mirror" : "official", detail };
    if (ok) {
      installedThisSession.push(result);
      // 装完刷新 PATH 探测（deno 默认装到 ~/.deno/bin）
      if (tool === "deno" || tool === "opencode") {
        Deno.env.set("PATH", `${Deno.env.get("HOME")}/.deno/bin:${Deno.env.get("HOME")}/.opencode/bin:${Deno.env.get("PATH") ?? ""}`);
      }
    }
    return result;
  } catch (e) {
    return { tool, ok: false, via: useMirror ? "mirror" : "official", detail: String((e as Error).message) };
  }
}
