// 检索：FTS5 为主（离线、无 LLM），语义为辅（配置 key 后 RRF 混合）。
import { ftsSearch, db } from "./db.ts";
import { getEmbeddingConfig, embedQuery } from "./pipeline/indexer.ts";

export interface SearchHit {
  chunkId: number;
  path: string;
  content: string;
  score: number;
  repoId?: number;
  repoName?: string;
}

/** 全能机器人：跨所有已就绪知识库检索并合并，结果标注所属知识库 */
export async function searchAll(query: string, limit = 20): Promise<SearchHit[]> {
  const repos = db().prepare("SELECT id, name FROM repo WHERE status='ready'").all() as { id: number; name: string }[];
  const groups = await Promise.all(repos.map(async (r) =>
    (await searchRepo(r.id, query, limit)).map((h) => ({ ...h, repoId: r.id, repoName: r.name }))
  ));
  return groups.flat().sort((a, b) => b.score - a.score).slice(0, limit);
}

export async function searchRepo(repoId: number, query: string, limit = 20): Promise<SearchHit[]> {
  const ftsHits: SearchHit[] = (ftsSearch(repoId, query, limit) as { id: number; path: string; content: string; rank: number }[]).map((row) => {
    // bm25 越小越相关，转为分数
    return { chunkId: row.id, path: row.path, content: row.content, score: -row.rank };
  });

  const emb = await getEmbeddingConfig();
  if (!emb) return ftsHits;

  const qvec = await embedQuery(emb, query);
  if (!qvec) return ftsHits;

  const rows = db().prepare(`
    SELECT c.id, c.path, c.content, e.vec
    FROM chunk_embedding e JOIN chunk c ON c.id = e.chunk_id
    WHERE c.repo_id = ?
  `).all(repoId) as { id: number; path: string; content: string; vec: Uint8Array }[];

  const semantic: SearchHit[] = rows.map((r) => ({
    chunkId: r.id,
    path: r.path,
    content: r.content,
    score: cosine(qvec, new Float32Array(new Uint8Array(r.vec).buffer)),
  })).sort((a, b) => b.score - a.score).slice(0, limit);

  return rrfMerge(ftsHits, semantic, limit);
}

function rrfMerge(a: SearchHit[], b: SearchHit[], limit = 20, k = 60): SearchHit[] {
  const byId = new Map<number, SearchHit>();
  const rankOf = (arr: SearchHit[]) =>
    new Map(arr.map((h, i) => [h.chunkId, 1 / (k + i + 1)]));
  const ra = rankOf(a);
  const rb = rankOf(b);
  for (const h of [...a, ...b]) {
    if (!byId.has(h.chunkId)) byId.set(h.chunkId, { ...h, score: 0 });
  }
  for (const [id, h] of byId) {
    h.score = (ra.get(id) ?? 0) + (rb.get(id) ?? 0);
  }
  return [...byId.values()].sort((x, y) => y.score - x.score).slice(0, limit);
}

function cosine(a: number[] | Float32Array, b: Float32Array): number {
  let dot = 0, na = 0, nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
}
