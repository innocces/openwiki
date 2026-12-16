// 后端 i18n：setup/licenses 等自有文案按请求语言返回（zh | en）。
// 运行时动态消息（LLM/进程错误）不做翻译。
export type Lang = "zh" | "en";

export function pickLang(req: Request): Lang {
  // 优先 X-Openwiki-Lang，其次 Accept-Language（zh* → zh，en* → en，默认 zh）
  const explicit = req.headers.get("x-openwiki-lang");
  if (explicit === "en" || explicit === "zh") return explicit;
  const al = req.headers.get("accept-language") ?? "";
  if (/^en\b/i.test(al.trim()) || /,\s*en\b/i.test(al)) return "en";
  if (/zh/i.test(al)) return "zh";
  return "zh";
}

export const SETUP_STRINGS: Record<Lang, Record<string, { name: string; why: string }>> = {
  zh: {
    deno: {
      name: "Deno 运行时",
      why: "openwiki 后端引擎基于 Deno。桌面版已内嵌运行时；仅 CLI/开发模式需要。",
    },
    git: { name: "Git", why: "远程仓库需要 git 浅克隆后才能分析。" },
    opencode: {
      name: "OpenCode CLI",
      why: "AI 生成能力来自 opencode 免费模型（免费档必须经其客户端使用）。",
    },
    claude: {
      name: "Claude Code CLI",
      why: "可选 Agent 工具：用于知识库问答/修复时代理执行，使用你自己的登录态。",
    },
    codex: {
      name: "Codex CLI",
      why: "可选 Agent 工具：支持 daemon 模式代理执行任务。",
    },
    pi: {
      name: "Pi CLI",
      why: "可选 Agent 工具：复用 opencode 免费模型，支持 rpc / print 模式。",
    },
  },
  en: {
    deno: {
      name: "Deno runtime",
      why: "OpenWiki's backend engine runs on Deno. Bundled in the desktop app; only needed for CLI/dev mode.",
    },
    git: { name: "Git", why: "Remote repositories need a shallow git clone before analysis." },
    opencode: {
      name: "OpenCode CLI",
      why: "AI generation is powered by OpenCode free models (free tier must go through its client).",
    },
    claude: {
      name: "Claude Code CLI",
      why: "Optional agent tool: executes Q&A/fix tasks with your own login.",
    },
    codex: {
      name: "Codex CLI",
      why: "Optional agent tool: supports daemon-mode task delegation.",
    },
    pi: {
      name: "Pi CLI",
      why: "Optional agent tool: reuses OpenCode free models via rpc / print mode.",
    },
  },
};

export const DISCLAIMERS: Record<Lang, string[]> = {
  zh: [
    "AI 生成内容可能不准确或遗漏，使用前请自行核对源码。本应用不对生成内容的正确性作任何担保。",
    "免费模型存在隐私与数据留存差异（部分试用模型数据留存最长 30 天或仅限试用用途）。请在模型选择页查看对应提示，勿提交敏感/涉密代码。",
    "通过本应用引入的仓库内容由使用者自行负责，请确保遵守上游仓库许可与使用条款。",
    "OpenCode 免费额度由服务方提供并可能随时调整；本应用不承诺任何服务可用性。",
  ],
  en: [
    "AI-generated content may be inaccurate or incomplete. Always verify against the source code; OpenWiki provides no warranty on generated content.",
    "Free models differ in privacy and data-retention terms (some trial models retain data up to 30 days or are trial-use only). Review the notice in the model picker and avoid submitting sensitive or classified code.",
    "You are responsible for the repositories you ingest; comply with upstream licenses and terms of use.",
    "OpenCode free quota is provided by the service and may change at any time; OpenWiki makes no availability guarantees.",
  ],
};

export const PRIVACY_NOTICES: Record<Lang, Record<string, string>> = {
  zh: {
    "beam-free": "Beam Free：数据保留 30 天（官方模型页标注）。",
    "nemotron-3.5-lightning-free": "NVIDIA Nemotron 试用条款：仅限试用用途，请勿提交个人或机密数据。",
    "nemotron-3.5-super-vl-free": "NVIDIA Nemotron 试用条款：仅限试用用途，请勿提交个人或机密数据。",
  },
  en: {
    "beam-free": "Beam Free: data is retained for 30 days (per official model page).",
    "nemotron-3.5-lightning-free": "NVIDIA Nemotron trial terms: trial use only — do not submit personal or confidential data.",
    "nemotron-3.5-super-vl-free": "NVIDIA Nemotron trial terms: trial use only — do not submit personal or confidential data.",
  },
};

export const COMPONENT_NOTES: Record<Lang, Record<string, string>> = {
  zh: {
    self: "本项目",
    repomix: "仓库打包引擎",
    opencode: "外部 CLI，非打包分发，运行时检测安装",
  },
  en: {
    self: "This project",
    repomix: "Repository packing engine",
    opencode: "External CLI, not bundled; detected/installed at runtime",
  },
};
