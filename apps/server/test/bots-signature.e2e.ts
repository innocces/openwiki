// 测试点：钉钉 webhook 签名校验（中转透传 timestamp/sign 后必须能验通过）。
import { assert, assertEquals } from "@std/assert";
import { parseDingTalk } from "../src/bots/adapters.ts";
import type { BotConfig } from "../src/bots/config.ts";

async function sign(secret: string, ts: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${ts}\n${secret}`));
  return btoa(String.fromCharCode(...new Uint8Array(sig)));
}

Deno.test("e2e: bots — 钉钉签名验签", async () => {
  const secret = "test-secret";
  const cfg = {
    bots: [], bindings: [],
    dingtalk: { enabled: true, secret },
    feishu: { enabled: false },
    style: "professional" as const,
    hardRules: [],
    relay: { enabled: false, url: "", clientId: "", token: "" },
  } satisfies BotConfig;
  const body = JSON.stringify({ text: { content: "测试问题" }, sessionWebhook: "http://127.0.0.1/hook", conversationId: "chat-x" });

  const ts = String(Date.now());
  const valid = await sign(secret, ts);
  const ok = await parseDingTalk(body, new URL(`https://example.com/hook?timestamp=${ts}&sign=${encodeURIComponent(valid)}`), cfg);
  assert(ok, "正确签名应通过");
  assertEquals(ok?.text, "测试问题");
  assertEquals(ok?.externalId, "chat-x");

  const bad = await parseDingTalk(body, new URL(`https://example.com/hook?timestamp=${ts}&sign=wrong`), cfg);
  assertEquals(bad, null, "错误签名必须拒绝");

  const missing = await parseDingTalk(body, new URL("https://example.com/hook"), cfg);
  assertEquals(missing, null, "缺少签名必须拒绝");
});
