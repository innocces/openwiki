// 本地索引：切块 → FTS5 全文（默认无 LLM）；可选语义扩展（用户提供 embedding key）。
import { join } from "@std/path";
import { clearChunks, insertChunk, getSetting, db } from "../db.ts";
import { unseal } from "../crypto.ts";

const CHUNK_SIZE = 1600;
const CHUNK_OVERLAP = 200;

export async function indexRepo(repoId: number, localPath: string, files: string[]) {
  clearChunks(repoId);
  let count = 0;
  // 大仓库防失控：最多索引 800 个文件
  for (const rel of files.slice(0, 800)) {
    const full = join(localPath, rel);
    if (!full.startsWith(localPath)) continue;
    let content: string;
    try {
      content = await Deno.readTextFile(full);
    } catch {
      continue; // 二进制/读失败跳过
    }
    if (content.length > 200_000) content = content.slice(0, 200_000);
    if (!content.trim()) continue;
    for (const chunk of splitChunks(content)) {
      insertChunk(repoId, rel, chunk);
      count++;
    }
  }
  await maybeEmbedRepo(repoId);
  return count;
}

function splitChunks(content: string): string[] {
  const chunks: string[] = [];
  // 优先按空行边界切，减少语义断裂
  const paras = content.split(/\n\s*\n/);
  let buf = "";
  for (const p of paras) {
    if ((buf + "\n\n" + p).length <= CHUNK_SIZE) {
      buf = buf ? buf + "\n\n" + p : p;
    } else {
      if (buf.trim()) chunks.push(buf.trim());
      if (p.length > CHUNK_SIZE) {
        // 单段超长：滑动窗口
        for (let i = 0; i < p.length; i += CHUNK_SIZE - CHUNK_OVERLAP) {
          chunks.push(p.slice(i, i + CHUNK_SIZE));
          if (i + CHUNK_SIZE >= p.length) break;
        }
        buf = "";
      } else {
        buf = p;
      }
    }
  }
  if (buf.trim()) chunks.push(buf.trim());
  return chunks;
}

// ---------- 可选语义扩展（简报第 4 条：用户配置 key 后启用） ----------

export interface EmbeddingConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export async function getEmbeddingConfig(): Promise<EmbeddingConfig | null> {
  const raw = getSetting("embedding");
  if (!raw) return null;
  try {
    const j = JSON.parse(raw);
    const apiKey = j.apiKeyEnc ? await unseal(j.apiKeyEnc) : j.apiKey;
    if (j.baseUrl && apiKey && j.model) return { baseUrl: j.baseUrl, apiKey, model: j.model };
  } catch { /* ignore */ }
  return null;
}

async function maybeEmbedRepo(repoId: number) {
  const emb = await getEmbeddingConfig();
  if (!emb) return;
  const rows = db().prepare(
    "SELECT id, content FROM chunk WHERE repo_id=? AND id NOT IN (SELECT chunk_id FROM chunk_embedding)",
  ).all(repoId) as { id: number; content: string }[];
  const BATCH = 32;
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    try {
      const vecs = await embedTexts(emb, batch.map((r) => r.content.slice(0, 4000)));
      const ins = db().prepare("INSERT OR REPLACE INTO chunk_embedding(chunk_id, vec) VALUES(?,?)");
      for (let k = 0; k < vecs.length; k++) {
        if (vecs[k]) ins.run(batch[k].id, new Uint8Array(new Float32Array(vecs[k]).buffer));
      }
    } catch (e) {
      console.error("[indexer] embedding 失败（跳过该批）", (e as Error).message);
    }
  }
}

async function embedTexts(emb: EmbeddingConfig, texts: string[]): Promise<number[][]> {
  const url = emb.baseUrl.replace(/\/$/, "") + "/embeddings";
  const r = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${emb.apiKey}` },
    body: JSON.stringify({ model: emb.model, input: texts }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!r.ok) throw new Error(`embedding ${r.status}: ${await r.text()}`);
  const j = await r.json();
  return (j.data ?? []).map((d: { embedding: number[] }) => d.embedding);
}

/** 查询向量（无缓存，查询量小） */
export async function embedQuery(emb: EmbeddingConfig, text: string): Promise<number[] | null> {
  try {
    const [v] = await embedTexts(emb, [text.slice(0, 4000)]);
    return v ?? null;
  } catch {
    return null;
  }
}
