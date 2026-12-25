// 出站轮询中转：本机 App 主动向公网 Worker 拉取机器人事件。
// 机器人 webhook 只需要指向 Worker，无需本机具备公网 IP 或端口映射。
import { getBotConfig } from "./config.ts";
import { parseDingTalk, parseFeishu, type BotMessage } from "./adapters.ts";
import { handleBotMessage } from "./handler.ts";

interface RelayEvent {
  at: number;
  provider: "dingtalk" | "feishu";
  bot?: string;
  query?: Record<string, string>;
  body: string;
  headers: Record<string, string>;
}

let timer: ReturnType<typeof setInterval> | null = null;
let running = false;

async function pollOnce(): Promise<void> {
  if (running) return;
  const cfg = await getBotConfig();
  if (!cfg.relay.enabled || !cfg.relay.clientId || !cfg.relay.token) return;
  running = true;
  try {
    const base = (cfg.relay.url || "https://openwiki-download.jiangjiangjiangxi.workers.dev").replace(/\/$/, "");
    const q = new URLSearchParams({ client: cfg.relay.clientId, token: cfg.relay.token });
    const res = await fetch(`${base}/relay/poll?${q}`, { signal: AbortSignal.timeout(12_000) });
    if (!res.ok) return;
    const { events } = await res.json() as { events: RelayEvent[] };
    for (const ev of events) {
      try {
        let msg: BotMessage | null = null;
        if (ev.provider === "dingtalk") {
          const q = new URLSearchParams(ev.query ?? {});
          q.delete("client");
          q.delete("bot");
          const rest = q.toString();
          const url = `${base}/bots/dingtalk/webhook?client=${cfg.relay.clientId}${rest ? `&${rest}` : ""}`;
          msg = await parseDingTalk(ev.body, new URL(url), cfg, ev.bot);
        } else {
          const parsed = await parseFeishu(ev.body, new Headers(ev.headers ?? {}), cfg, ev.bot);
          msg = parsed.message ?? null;
        }
        if (msg) void handleBotMessage(msg).catch((e) => console.error("[relay] bot 处理失败", (e as Error).stack));
      } catch (e) {
        console.error("[relay] 解析事件失败", (e as Error).message);
      }
    }
  } catch (e) {
    // 网络波动静默重试，避免刷屏
    if (Deno.env.get("OPENWIKI_DEBUG_RELAY") === "1") console.error("[relay]", (e as Error).message);
  } finally {
    running = false;
  }
}

export function startRelay(): void {
  if (timer) return;
  void register();
  timer = setInterval(() => void pollOnce(), 2500);
}

export function stopRelay(): void {
  if (timer) clearInterval(timer);
  timer = null;
}

/** 配置变更后重新注册（clientId/token 变化时调用） */
export async function register(): Promise<{ ok: boolean; error?: string; webhookUrls?: Record<string, string> }> {
  const cfg = await getBotConfig();
  if (!cfg.relay.enabled || !cfg.relay.clientId || !cfg.relay.token) {
    return { ok: false, error: "中转未启用或缺少 clientId/token" };
  }
  const base = (cfg.relay.url || "https://openwiki-download.jiangjiangjiangxi.workers.dev").replace(/\/$/, "");
  try {
    const res = await fetch(`${base}/relay/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientId: cfg.relay.clientId, token: cfg.relay.token }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { ok: false, error: `注册失败：${res.status}` };
    return {
      ok: true,
      webhookUrls: {
        dingtalk: `${base}/bots/dingtalk/webhook?client=${cfg.relay.clientId}`,
        feishu: `${base}/bots/feishu/webhook?client=${cfg.relay.clientId}`,
        note: "为每个机器人单独建 webhook 时，在地址后追加 &bot=<机器人 ID>",
      },
    };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
