// OpenWiki 下载页 Cloudflare Worker：
//  - /            → 静态下载页（assets）
//  - /api/latest-release → 服务端代理 GitHub Releases（边缘缓存 10 分钟，避免客户端 403/限流）
//  - 其余路径      → assets 兜底
export default {
  async fetch(request, env, ctx) {
    try {
      return await route(request, env, ctx);
    } catch (e) {
      return new Response("worker error: " + String(e && e.message || e), { status: 500 });
    }
  },
};

async function route(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/api/latest-release") {
      return handleLatestRelease(request, env, ctx);
    }

    // 机器人中转：公网只回调 Worker，本地 App 通过出站轮询取事件，无需公网入站
    if (url.pathname === "/relay/register" && request.method === "POST") {
      const { clientId, token } = await request.json();
      if (!clientId || !token) return freshJson({ error: "clientId/token required" }, 400);
      await env.OW_RELAY.put(`client:${clientId}`, JSON.stringify({ token, at: Date.now() }));
      return freshJson({ ok: true });
    }
    if (url.pathname === "/relay/poll") {
      const clientId = url.searchParams.get("client") ?? "";
      const token = url.searchParams.get("token") ?? "";
      const info = await env.OW_RELAY.get(`client:${clientId}`, "json");
      if (!info || info.token !== token) return freshJson({ error: "unauthorized" }, 401);
      const key = `events:${clientId}`;
      const events = (await env.OW_RELAY.get(key, "json")) ?? [];
      if (events.length) await env.OW_RELAY.put(key, "[]");
      return freshJson({ events });
    }
    const botMatch = url.pathname.match(/^\/bots\/(dingtalk|feishu)\/webhook$/);
    if (botMatch && request.method === "POST") {
      const clientId = url.searchParams.get("client") ?? "";
      if (!clientId) return freshJson({ error: "client required" }, 400);
      const raw = await request.text();
      let body;
      try { body = JSON.parse(raw); } catch { return freshJson({ error: "invalid json" }, 400); }
      // 飞书 URL 校验必须立即回显 challenge
      if (body.type === "url_verification") return freshJson({ challenge: body.challenge ?? "" });
      const key = `events:${clientId}`;
      const events = (await env.OW_RELAY.get(key, "json")) ?? [];
      events.push({
        at: Date.now(),
        provider: botMatch[1],
        bot: url.searchParams.get("bot") || "",
        // 透传钉钉签名参数（timestamp/sign），否则本机验签必然失败
        query: Object.fromEntries(url.searchParams),
        body: raw,
        headers: {
          "x-lark-request-timestamp": request.headers.get("x-lark-request-timestamp") || "",
          "x-lark-request-nonce": request.headers.get("x-lark-request-nonce") || "",
          "x-lark-signature": request.headers.get("x-lark-signature") || "",
          "x-lark-token": request.headers.get("x-lark-token") || "",
        },
      });
      await env.OW_RELAY.put(key, JSON.stringify(events.slice(-20)));
      return freshJson({ ok: true });
    }

    // 大文件（演示视频）从 R2 读取，绕开 Workers Assets 25MB 限制
    if (url.pathname === "/demo/demo-app.mov") {
      try {
        if (!env.DEMO) return new Response("R2 binding DEMO missing", { status: 500 });
        const obj = await env.DEMO.get("demo-app.mov");
        if (!obj) return new Response("object not found in R2", { status: 404 });
        const headers = new Headers();
        obj.writeHttpMetadata(headers);
        headers.set("content-type", "video/quicktime");
        headers.set("etag", obj.httpEtag);
        headers.set("cache-control", "public, max-age=86400");
        return new Response(obj.body, { headers });
      } catch (e) {
        return new Response("R2 error: " + String(e && e.message || e), { status: 500 });
      }
    }

    return env.ASSETS.fetch(request);
}

async function handleLatestRelease(request, env, ctx) {
  const cache = caches.default;
  const cacheKey = new Request("https://cache.openwiki.internal/latest-release-v2", request);

  const cached = await cache.match(cacheKey);
  if (cached) {
    return withCors(cached);
  }

  // 不走 GitHub API（匿名限额 60/h/IP，Cloudflare 出口极易 403）：
  // releases/latest 的 302 Location 解析 tag，再抓 expanded_assets 页面提取资产链接
  const r0 = await fetch("https://github.com/innocces/openwiki/releases/latest", {
    redirect: "manual",
    headers: { "User-Agent": "openwiki-download-page" },
  });
  if (r0.status !== 302 && r0.status !== 301 && r0.status !== 307 && r0.status !== 308) {
    // 非 302（如尚无 release 时 404）直接透传状态
    return withCors(json({ error: `github ${r0.status}` }, r0.status === 404 ? 404 : 502));
  }
  const loc = r0.headers.get("location") ?? "";
  const tag = loc.split("/tag/")[1] ?? "";
  if (!tag) return withCors(json({ error: "no tag redirect" }, 502));

  const page = await fetch(`https://github.com/innocces/openwiki/releases/expanded_assets/${tag}`, {
    headers: { "User-Agent": "openwiki-download-page" },
  });
  const html = page.ok ? await page.text() : "";
  const urls = [...html.matchAll(/href="(\/innocces\/openwiki\/releases\/download\/[^"]+)"/g)]
    .map((m) => "https://github.com" + m[1]);

  const body = json({
    tag,
    name: tag,
    url: `https://github.com/innocces/openwiki/releases/tag/${tag}`,
    assets: urls.map((u) => ({ name: u.split("/").pop(), url: u, browser_download_url: u })),
  });

  // 只缓存成功响应，避免错误被缓存 10 分钟
  if (body.status === 200) {
    const res = new Response(body.body, { status: 200, headers: body.headers });
    res.headers.set("Cache-Control", "public, max-age=600");
    ctx.waitUntil(cache.put(cacheKey, res.clone()));
    return withCors(res);
  }
  return withCors(new Response(body.body, { status: body.status, headers: body.headers }));
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "public, max-age=600" },
  });
}

function freshJson(data, status = 200) {
  const r = json(data, status);
  r.headers.set("cache-control", "no-store");
  return r;
}

function withCors(res) {
  // cache.match 返回的响应 headers 不可变，必须复制重建
  const h = new Headers(res.headers);
  h.set("Access-Control-Allow-Origin", "*");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}
