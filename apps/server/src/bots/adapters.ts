// 机器人适配器：钉钉 / 飞书。验签 → 解析消息 → 异步回复。
import type { BotConfig } from "./config.ts";

export interface BotMessage {
  provider: "dingtalk" | "feishu";
  botId?: string;
  externalId: string;
  issueRef: string;
  text: string;
  lang: "zh" | "en";
  /** 先发状态消息，答案就绪后由 reply 编辑/追加 */
  status: (text: string) => Promise<void>;
  reply: (markdown: string) => Promise<void>;
}

async function hmacBase64(key: string, data: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(data));
  return btoa(String.fromCharCode(...new Uint8Array(sig)));
}

function cleanText(s: string): string {
  return s.replace(/^\s*@\S+\s*/, "").replace(/^\s+/g, "").trim();
}

// ---------- 钉钉 ----------
export async function parseDingTalk(
  raw: string,
  url: URL,
  cfg: BotConfig,
  botId?: string,
): Promise<BotMessage | null> {
  const secret = cfg.dingtalk.secret;
  if (secret) {
    const ts = url.searchParams.get("timestamp") ?? "";
    const sign = url.searchParams.get("sign") ?? "";
    if (!ts || !sign || (await hmacBase64(secret, `${ts}\n${secret}`)) !== sign) return null;
  }
  const body = JSON.parse(raw) as Record<string, unknown>;
  const text = String((body.text as { content?: string } | undefined)?.content ??
    (body.markdown as { text?: string } | undefined)?.text ?? "");
  const webhook = String(body.sessionWebhook ?? "");
  if (!text || !webhook) return null;
  return {
    provider: "dingtalk",
    botId,
    externalId: String(body.conversationId ?? body.senderStaffId ?? "dingtalk"),
    issueRef: String(body.msgId ?? body.msgtype ?? ""),
    text: cleanText(text),
    lang: "zh",
    status: async (text) => {
      const r = await fetch(webhook, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ msgtype: "text", text: { content: `⏳ ${text}` } }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!r.ok) throw new Error(`钉钉状态发送失败：${r.status}`);
    },
    reply: async (markdown) => {
      const r = await fetch(webhook, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          msgtype: "markdown",
          markdown: { title: "OpenWiki 问答", text: markdown.slice(0, 6000) },
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!r.ok) throw new Error(`钉钉回复失败：${r.status}`);
    },
  };
}

// ---------- 飞书 ----------
let feishuToken: { value: string; expires: number } | null = null;

async function tenantToken(cfg: BotConfig): Promise<string> {
  if (feishuToken && Date.now() < feishuToken.expires) return feishuToken.value;
  const appId = cfg.feishu.appId;
  const appSecret = cfg.feishu.appSecret;
  if (!appId || !appSecret) throw new Error("飞书 appId/appSecret 未配置");
  const r = await fetch("https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ app_id: appId, app_secret: appSecret }),
    signal: AbortSignal.timeout(15_000),
  });
  const j = await r.json() as { tenant_access_token?: string; expire?: number; code?: number };
  if (!j.tenant_access_token) throw new Error(`飞书 token 获取失败：${j.code}`);
  feishuToken = { value: j.tenant_access_token, expires: Date.now() + (j.expire ?? 7200) * 1000 - 60_000 };
  return feishuToken.value;
}

export async function parseFeishu(
  raw: string,
  headers: Headers,
  cfg: BotConfig,
  botId?: string,
): Promise<{ challenge?: string; message?: BotMessage }> {
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw) as Record<string, unknown>; } catch { return {}; }
  const encryptKey = cfg.feishu.encryptKey;
  if (encryptKey) {
    const ts = headers.get("x-lark-request-timestamp") ?? "";
    const nonce = headers.get("x-lark-request-nonce") ?? "";
    const sig = headers.get("x-lark-signature") ?? "";
    if (!ts || !sig || (await hmacBase64(encryptKey, `${ts}\n${nonce}\n${raw}`)) !== sig) return {};
  }
  // 飞书 URL 校验在 body.token 中带 verification token；事件回调可能不带该字段。
  // 只在出现 token 时校验，避免把合法事件误拒。
  const token = cfg.feishu.verificationToken;
  const presented = String(body.token ?? headers.get("x-lark-token") ?? "");
  if (token && presented && presented !== token) return {};
  if (body.type === "url_verification" && token && presented !== token) return {};
  if (body.type === "url_verification") return { challenge: String(body.challenge ?? "") };
  const header = body.header as { event_id?: string; event_type?: string } | undefined;
  if (header?.event_type !== "im.message.receive_v1") return {};
  const event = body.event as {
    message?: { content?: string; message_id?: string; chat_id?: string };
    sender?: { sender_id?: { open_id?: string } };
  } | undefined;
  const content = JSON.parse(event?.message?.content ?? "{}") as { text?: string };
  const text = cleanText(content.text ?? "");
  const chatId = String(event?.message?.chat_id ?? "");
  const messageId = String(event?.message?.message_id ?? "");
  if (!text || !chatId) return {};
  let statusMsgId = "";
  const status = async (statusText: string) => {
    const token = await tenantToken(cfg);
    const r = await fetch("https://open.feishu.cn/open-apis/im/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({
        receive_id: chatId,
        receive_id_type: "chat_id",
        msg_type: "text",
        content: JSON.stringify({ text: `⏳ ${statusText}` }),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) return; // 状态失败不影响主流程
    const j = await r.json() as { data?: { message_id?: string } };
    statusMsgId = j.data?.message_id ?? "";
  };
  const reply = async (markdown: string) => {
    const token = await tenantToken(cfg);
    // 有状态消息时先尝试编辑它（打字机式“先状态后答案”）
    if (statusMsgId) {
      const edit = await fetch(`https://open.feishu.cn/open-apis/im/v1/messages/${statusMsgId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ msg_type: "text", content: JSON.stringify({ text: markdown.slice(0, 8000) }) }),
        signal: AbortSignal.timeout(15_000),
      });
      if (edit.ok) return;
    }
    const r = await fetch("https://open.feishu.cn/open-apis/im/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({
        receive_id: chatId,
        receive_id_type: "chat_id",
        msg_type: "text",
        content: JSON.stringify({ text: markdown.slice(0, 8000) }),
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) throw new Error(`飞书回复失败：${r.status}`);
  };
  return {
    message: {
      provider: "feishu",
      botId,
      externalId: chatId,
      issueRef: messageId || String(header?.event_id ?? ""),
      text,
      lang: "zh",
      status,
      reply,
    },
  };
}
