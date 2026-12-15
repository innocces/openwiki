// 后端 API 客户端 + SSE 订阅。BASE 在桌面壳注入（window.__OPENWIKI_API__），开发时默认同源代理。
import { invoke } from "@tauri-apps/api/core";

// 桌面模式经由 rust 层 ow_fetch 转发（reqwest），绕开 WKWebView 对本地 http 的网络限制
declare global {
  interface Window {
    __OPENWIKI_API__?: string;
  }
}

interface OwFetchResponse { status: number; body: string }

async function desktopFetch(url: string, init?: RequestInit): Promise<Response> {
  const invokeFn = invoke;
  const headers: Record<string, string> = {};
  new Headers(init?.headers).forEach((v, k) => { headers[k] = v; });
  const body = typeof init?.body === "string" ? init.body : init?.body ? String(init.body) : null;
  const res = await invokeFn("ow_fetch", {
    req: { method: init?.method ?? "GET", url, headers, body },
  }) as OwFetchResponse;
  return new Response(res.body, { status: res.status });
}
declare global {
  interface Window {
    __OPENWIKI_API__?: string;
  }
}

const isDesktop = () => location.protocol.startsWith("tauri") || location.protocol === "asset:";

// 桌面壳在 sidecar 端口解析后注入 __OPENWIKI_API__；UI 需等它就绪再发请求（竞态防护）。
let basePromise: Promise<string> | null = null;

const DESKTOP_PORT = 41888;

async function reachable(base: string): Promise<boolean> {
  try {
    const r = await desktopFetch(`${base}/api/info`, { method: "GET" });
    return r.ok;
  } catch {
    return false;
  }
}

async function resolveBase(): Promise<string> {
  if (window.__OPENWIKI_API__) return window.__OPENWIKI_API__;
  // 桌面环境判定：tauri asset protocol（release）与 http://tauri.localhost（部分平台）均非 http(s) 常规形态
  const proto = location.protocol;
  const isDesktop = proto.startsWith("tauri") || proto === "asset:" || proto === "http://tauri.localhost";
  if (isDesktop) {
    // 桌面：sidecar 固定 41888（main.rs spawn 时注入），轮询直至就绪
    const base = `http://127.0.0.1:${DESKTOP_PORT}`;
    if (!basePromise) {
      basePromise = (async () => {
        const started = Date.now();
        while (Date.now() - started < 20000) {
          if (await reachable(base)) return base;
          await new Promise((r) => setTimeout(r, 300));
        }
        throw new Error("sidecar not reachable on fixed port in 20s");
      })();
    }
    return basePromise;
  }
  return ""; // dev/浏览器：相对路径走 vite 代理
}

export const BASE = "";

export interface ToolStatus {
  tool: "deno" | "git" | "opencode";
  name: string;
  required: boolean;
  ok: boolean;
  version?: string;
  path?: string;
  why: string;
  installCmd?: string;
}

export interface Repo {
  id: number;
  name: string;
  source_type: "local" | "remote";
  source_url: string | null;
  local_path: string | null;
  status: string;
  /** 1=锁定：禁止删除与重新生成 */
  locked: number;
  /** 1=自动检测仓库变化并增量生成 */
  auto_sync?: number;
  git_head?: string | null;
  content_sig?: string | null;
  last_generated_at?: string | null;
  created_at: string;
}

export interface PageMeta {
  page_key: string;
  title: string;
  title_en?: string | null;
  parent_key: string | null;
  order_idx: number;
  summary: string | null;
  summary_en?: string | null;
  status: string;
}

export interface Job {
  id: number;
  repo_id: number;
  kind: string;
  status: string;
  model: string | null;
  always_recommended: number;
  enhance: number;
  progress_json: string;
  error: string | null;
  resume_at: string | null;
}

export interface Step {
  id: number;
  seq: number;
  kind: string;
  title: string;
  status: string;
  error: string | null;
}

export interface ModelInfo {
  id: string;
  provider: string;
  name?: string;
  contextLength?: number;
  free: boolean;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const base = await resolveBase();
  // 后端自有文案按语言返回（setup/licenses 等）
  const lang = localStorage.getItem("openwiki-lang") ?? navigator.language;
  const headers = new Headers(init?.headers);
  headers.set("Accept-Language", lang);
  const r = isDesktop()
    ? await desktopFetch(`${base}${path}`, { ...init, headers })
    : await fetch(`${base}${path}`, { ...init, headers });
  if (!r.ok) {
    let msg = `${r.status}`;
    try { msg = ((await r.json()) as { error?: string }).error ?? msg; } catch { /* ignore */ }
    throw new Error(msg);
  }
  return await r.json() as T;
}

/** NDJSON 流式请求：浏览器逐行读取；桌面端由 ow_fetch 缓冲后逐行回放。 */
export async function apiStream(
  path: string,
  init: RequestInit,
  onEvent: (ev: Record<string, unknown>) => void,
): Promise<void> {
  const base = await resolveBase();
  const headers = new Headers(init.headers);
  headers.set("accept", "application/x-ndjson");
  const handleLine = (line: string) => {
    const s = line.trim();
    if (s) { try { onEvent(JSON.parse(s) as Record<string, unknown>); } catch { /* ignore */ } }
  };
  if (isDesktop()) {
    const r = await desktopFetch(`${base}${path}`, { ...init, headers });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    (await r.text()).split("\n").forEach(handleLine);
    return;
  }
  const r = await fetch(`${base}${path}`, { ...init, headers });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const reader = r.body?.getReader();
  if (!reader) { (await r.text()).split("\n").forEach(handleLine); return; }
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    lines.forEach(handleLine);
  }
  handleLine(buf);
}

export async function openEvents(onEvent: (ev: Record<string, unknown>) => void): Promise<() => void> {
  const base = await resolveBase();
  if (isDesktop()) {
    // 桌面：SSE 不可走 webview → 轮询 jobs/repos 差分合成事件
    let lastJobs = "";
    let lastRepos = "";
    const timer = setInterval(async () => {
      try {
        const jobs = await desktopFetch(`${base}/api/jobs`, { method: "GET" });
        const jtext = await jobs.text();
        if (jobs.ok && jtext !== lastJobs) {
          onEvent({ type: "job:update", status: "poll", detail: undefined });
          lastJobs = jtext;
        }
        const repos = await desktopFetch(`${base}/api/repos`, { method: "GET" });
        const rtext = await repos.text();
        if (repos.ok && rtext !== lastRepos) {
          onEvent({ type: "repo:update", status: "poll" });
          lastRepos = rtext;
        }
      } catch { /* 下一轮重试 */ }
    }, 1800);
    return () => clearInterval(timer);
  }
  if (true) {
    // dev/浏览器：原生 EventSource
    const es = new EventSource(`${base}/api/events`);
    es.onmessage = (m) => {
      try { onEvent(JSON.parse(m.data) as Record<string, unknown>); } catch { /* ignore */ }
    };
    return () => es.close();
  }
  // 桌面：EventSource 不可用（同 fetch 限制）→ plugin fetch 流式解析 SSE
  let closed = false;
  const run = async () => {
    while (!closed) {
      try {
        const r = await tauriFetch(`${base}/api/events`);
        const reader = r.body?.getReader();
        if (!reader) throw new Error("no body");
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const chunks = buf.split("\n\n");
          buf = chunks.pop() ?? "";
          for (const chunk of chunks) {
            const line = chunk.split("\n").find((l) => l.startsWith("data: "));
            if (line) {
              try { onEvent(JSON.parse(line.slice(6)) as Record<string, unknown>); } catch { /* ignore */ }
            }
          }
        }
      } catch { /* 重连 */ }
      if (!closed) await new Promise((r2) => setTimeout(r2, 1500));
    }
  };
  void run();
  return () => { closed = true; };
}
