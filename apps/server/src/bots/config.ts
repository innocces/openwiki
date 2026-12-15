// 机器人 / Git 托管配置，统一存于 setting 表的 JSON 项。
import { getSetting, setSetting } from "../db.ts";

export interface BotConfig {
  /** 群/会话 → 知识库 id 的映射；同时作为“允许接入”的白名单 */
  bindings: { externalId: string; repoId: number; label?: string }[];
  dingtalk: { enabled: boolean; secret?: string; webhook?: string };
  feishu: { enabled: boolean; appId?: string; appSecret?: string; verificationToken?: string; encryptKey?: string };
  /** 回答风格：简洁 / 专业（含代码与提交推断） */
  style: "concise" | "professional";
  /** 中转服务：本机无公网入站时，由 App 出站轮询取机器人事件 */
  relay: {
    enabled: boolean;
    url: string;
    clientId: string;
    token: string;
  };
}

export interface GitHostConfig {
  provider: "github" | "gitlab";
  /** 自部署域名，如 https://gitlab.example.com；留空则用官方 SaaS */
  baseUrl?: string;
  token: string;
  /** 默认目标分支 */
  baseBranch?: string;
  /** 知识库 id → 仓库坐标（owner/repo 或 GitLab 项目 id/path） */
  repos: Record<string, { owner?: string; repo?: string; projectId?: string; path?: string }>;
  /** 自动检测的 API 版本信息（缓存） */
  detected?: { version: string; apiBase: string; compatible: boolean; note?: string };
}

const DEFAULT_RELAY = {
  enabled: false,
  url: "https://openwiki-download.jiangjiangjiangxi.workers.dev",
  clientId: "",
  token: "",
};

const DEFAULT_BOT: BotConfig = {
  bindings: [],
  dingtalk: { enabled: false },
  feishu: { enabled: false },
  style: "professional",
  relay: DEFAULT_RELAY,
};

export function getBotConfig(): BotConfig {
  const raw = getSetting("bots");
  if (!raw) return DEFAULT_BOT;
  try {
    const j = JSON.parse(raw) as Partial<BotConfig>;
    return {
      bindings: Array.isArray(j.bindings) ? j.bindings : [],
      dingtalk: { ...DEFAULT_BOT.dingtalk, ...(j.dingtalk ?? {}) },
      feishu: { ...DEFAULT_BOT.feishu, ...(j.feishu ?? {}) },
      style: j.style === "concise" ? "concise" : "professional",
      relay: { ...DEFAULT_RELAY, ...(j.relay ?? {}) },
    };
  } catch {
    return DEFAULT_BOT;
  }
}

export function setBotConfig(c: BotConfig): void {
  setSetting("bots", JSON.stringify(c));
}

export function getGitHostConfig(): GitHostConfig | null {
  const raw = getSetting("git_host");
  if (!raw) return null;
  try { return JSON.parse(raw) as GitHostConfig; } catch { return null; }
}

export function setGitHostConfig(c: GitHostConfig): void {
  setSetting("git_host", JSON.stringify(c));
}

/** 根据群/会话 id 找到绑定的知识库；未绑定返回 null（不处理，避免泄密） */
export function repoForExternal(externalId: string): number | null {
  const hit = getBotConfig().bindings.find((b) => b.externalId === externalId);
  return hit?.repoId ?? null;
}
