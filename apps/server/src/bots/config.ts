// 机器人 / Git 托管配置，统一存于 setting 表的 JSON 项。
// 敏感字段以 AES-256-GCM 加密落库；对 UI 返回掩码，避免 secret 被直接读取。
import { getSetting, setSetting } from "../db.ts";
import { MASK, seal, unseal } from "../crypto.ts";

export interface BotDef {
  id: string;
  name: string;
  provider: "dingtalk" | "feishu";
  /** 留空则用推荐模型 */
  model?: string;
  /** global=可检索全部知识库；bound=仅绑定知识库 */
  scope: "global" | "bound";
  repoIds: number[];
  enabled: boolean;
  /** 流式回复（飞书卡片 / 钉钉分段） */
  streaming: boolean;
}

export interface BotConfig {
  bots: BotDef[];
  /** 会话 → 知识库绑定（兼容旧配置；新配置以 bots[].repoIds 为准） */
  bindings: { externalId: string; repoId: number; label?: string }[];
  dingtalk: { enabled: boolean; secret?: string; webhook?: string; appKey?: string; appSecret?: string };
  feishu: { enabled: boolean; appId?: string; appSecret?: string; verificationToken?: string; encryptKey?: string };
  style: "concise" | "professional";
  /** 全局硬规则：注入问答与修复 prompt */
  hardRules: string[];
  relay: { enabled: boolean; url: string; clientId: string; token: string };
}

export interface GitHostConfig {
  provider: "github" | "gitlab";
  baseUrl?: string;
  token: string;
  baseBranch?: string;
  repos: Record<string, { owner?: string; repo?: string; projectId?: string; path?: string }>;
  detected?: { version: string; apiBase: string; compatible: boolean; note?: string };
}

const DEFAULT_RELAY = {
  enabled: false,
  url: "https://openwiki-download.jiangjiangjiangxi.workers.dev",
  clientId: "",
  token: "",
};

const DEFAULT_BOT: BotConfig = {
  bots: [],
  bindings: [],
  dingtalk: { enabled: false },
  feishu: { enabled: false },
  style: "professional",
  hardRules: [],
  relay: DEFAULT_RELAY,
};

type Stored = BotConfig & { _enc?: Record<string, string> };

export async function getBotConfig(): Promise<BotConfig> {
  const raw = getSetting("bots");
  if (!raw) return DEFAULT_BOT;
  try {
    const j = JSON.parse(raw) as Stored;
    const enc = j._enc ?? {};
    return {
      bots: Array.isArray(j.bots) ? j.bots : [],
      bindings: Array.isArray(j.bindings) ? j.bindings : [],
      dingtalk: { ...DEFAULT_BOT.dingtalk, ...(j.dingtalk ?? {}), secret: await unseal(enc.dingtalkSecret ?? "") },
      feishu: {
        ...DEFAULT_BOT.feishu,
        ...(j.feishu ?? {}),
        appSecret: await unseal(enc.feishuAppSecret ?? ""),
        verificationToken: await unseal(enc.feishuToken ?? ""),
        encryptKey: await unseal(enc.feishuEncrypt ?? ""),
      },
      style: j.style === "concise" ? "concise" : "professional",
      hardRules: Array.isArray(j.hardRules) ? j.hardRules : [],
      relay: { ...DEFAULT_RELAY, ...(j.relay ?? {}), token: await unseal(enc.relayToken ?? "") },
    };
  } catch {
    return DEFAULT_BOT;
  }
}

/** 供 UI 使用：敏感字段一律掩码 */
export async function getBotConfigPublic(): Promise<BotConfig> {
  const c = await getBotConfig();
  return {
    ...c,
    dingtalk: { ...c.dingtalk, secret: c.dingtalk.secret ? MASK : "" },
    feishu: {
      ...c.feishu,
      appSecret: c.feishu.appSecret ? MASK : "",
      verificationToken: c.feishu.verificationToken ? MASK : "",
      encryptKey: c.feishu.encryptKey ? MASK : "",
    },
    relay: { ...c.relay, token: c.relay.token ? MASK : "" },
  };
}

export async function setBotConfig(c: BotConfig): Promise<void> {
  const current = await getBotConfig();
  const keep = (value: string | undefined, old: string | undefined) =>
    value === MASK || value === undefined ? old : value;
  const dingSecret = keep(c.dingtalk.secret, current.dingtalk.secret);
  const feishuSecret = keep(c.feishu.appSecret, current.feishu.appSecret);
  const feishuToken = keep(c.feishu.verificationToken, current.feishu.verificationToken);
  const feishuEncrypt = keep(c.feishu.encryptKey, current.feishu.encryptKey);
  const relayToken = keep(c.relay.token, current.relay.token);
  const clean: BotConfig = {
    ...c,
    dingtalk: { ...c.dingtalk, secret: "" },
    feishu: { ...c.feishu, appSecret: "", verificationToken: "", encryptKey: "" },
    relay: { ...c.relay, token: "" },
  };
  const stored: Stored = {
    ...clean,
    _enc: {
      dingtalkSecret: await seal(dingSecret ?? ""),
      feishuAppSecret: await seal(feishuSecret ?? ""),
      feishuToken: await seal(feishuToken ?? ""),
      feishuEncrypt: await seal(feishuEncrypt ?? ""),
      relayToken: await seal(relayToken ?? ""),
    },
  };
  setSetting("bots", JSON.stringify(stored));
}

export async function getGitHostConfig(): Promise<GitHostConfig | null> {
  const raw = getSetting("git_host");
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as GitHostConfig & { _enc?: string };
    return { ...j, token: await unseal(j._enc ?? "") };
  } catch { return null; }
}

/** 供 UI 使用：token 掩码 */
export async function getGitHostConfigPublic(): Promise<GitHostConfig | null> {
  const c = await getGitHostConfig();
  return c ? { ...c, token: c.token ? MASK : "" } : null;
}

export async function setGitHostConfig(c: GitHostConfig): Promise<void> {
  const current = await getGitHostConfig();
  const token = c.token === MASK || !c.token ? current?.token ?? "" : c.token;
  const { token: _t, ...rest } = c;
  setSetting("git_host", JSON.stringify({ ...rest, _enc: await seal(token) }));
}

/** 根据群/会话 id 找到绑定的知识库；未绑定返回 null（不处理，避免泄密） */
export async function repoForExternal(externalId: string, botId?: string): Promise<number | null> {
  const c = await getBotConfig();
  const bot = botId ? c.bots.find((b) => b.id === botId) : undefined;
  if (bot?.scope === "global") return bot.repoIds[0] ?? null;
  if (bot?.repoIds.length) {
    // bound 模式的绑定由 externalId → repoId 映射决定
    const hit = c.bindings.find((b) => b.externalId === externalId && bot.repoIds.includes(b.repoId));
    if (hit) return hit.repoId;
    // 兼容：仅绑定一个库时直接用它
    return bot.repoIds.length === 1 ? bot.repoIds[0] : null;
  }
  const hit = c.bindings.find((b) => b.externalId === externalId);
  return hit?.repoId ?? null;
}
