// 后端 API 客户端 + SSE 订阅。BASE 在桌面壳注入（window.__OPENWIKI_API__），开发时默认同源代理。
export const BASE =
  (window as unknown as { __OPENWIKI_API__?: string }).__OPENWIKI_API__ ?? "";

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
  created_at: string;
}

export interface PageMeta {
  page_key: string;
  title: string;
  parent_key: string | null;
  order_idx: number;
  summary: string | null;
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
  // 后端自有文案按语言返回（setup/licenses 等）
  const lang = localStorage.getItem("openwiki-lang") ?? navigator.language;
  const headers = new Headers(init?.headers);
  headers.set("Accept-Language", lang);
  const r = await fetch(`${BASE}${path}`, { ...init, headers });
  if (!r.ok) {
    let msg = `${r.status}`;
    try { msg = ((await r.json()) as { error?: string }).error ?? msg; } catch { /* ignore */ }
    throw new Error(msg);
  }
  return await r.json() as T;
}

export function openEvents(onEvent: (ev: Record<string, unknown>) => void): () => void {
  const es = new EventSource(`${BASE}/api/events`);
  es.onmessage = (m) => {
    try { onEvent(JSON.parse(m.data) as Record<string, unknown>); } catch { /* ignore */ }
  };
  return () => es.close();
}
