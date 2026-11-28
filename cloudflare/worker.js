// OpenWiki 下载页 Cloudflare Worker：
//  - /            → 静态下载页（assets）
//  - /api/latest-release → 服务端代理 GitHub Releases（边缘缓存 10 分钟，避免客户端 403/限流）
//  - 其余路径      → assets 兜底
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/api/latest-release") {
      return handleLatestRelease(request, env, ctx);
    }

    return env.ASSETS.fetch(request);
  },
};

async function handleLatestRelease(request, env, ctx) {
  const cache = caches.default;
  const cacheKey = new Request("https://cache.openwiki.internal/latest-release", request);

  const cached = await cache.match(cacheKey);
  if (cached) {
    return withCors(cached);
  }

  const headers = {
    "User-Agent": "openwiki-download-page",
    Accept: "application/vnd.github+json",
  };
  if (env.GITHUB_TOKEN) headers.Authorization = `Bearer ${env.GITHUB_TOKEN}`;

  const gh = await fetch("https://api.github.com/repos/innocces/openwiki/releases/latest", { headers });
  if (!gh.ok) {
    return withCors(json({ error: `github ${gh.status}` }, gh.status === 404 ? 404 : 502));
  }
  const rel = await gh.json();

  const body = json({
    tag: rel.tag_name,
    name: rel.name,
    publishedAt: rel.published_at,
    url: rel.html_url,
    assets: (rel.assets ?? []).map((a) => ({
      name: a.name,
      size: a.size,
      downloads: a.download_count,
      url: a.browser_download_url,
    })),
  });

  // 边缘缓存 10 分钟
  const res = new Response(body.body, { status: body.status, headers: body.headers });
  res.headers.set("Cache-Control", "public, max-age=600");
  ctx.waitUntil(cache.put(cacheKey, res.clone()));
  return withCors(res);
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "public, max-age=600" },
  });
}

function withCors(res) {
  res.headers.set("Access-Control-Allow-Origin", "*");
  return res;
}
