// SQLite 持久层（node:sqlite，FTS5 全文索引）。
// 设计要点：job/job_step 全量落库 —— 进程崩溃与额度暂停共用同一套 checkpoint，恢复即续跑。
import { loadConfig, type Config } from "./config.ts";
import { createAdapter, type DbAdapter } from "./storage/index.ts";

let _db: DbAdapter | null = null;
let _cfg: Config | null = null;

export function cfg(): Config {
  if (!_cfg) throw new Error("config not initialized");
  return _cfg;
}

export async function initDb(config: Config): Promise<DbAdapter> {
  _cfg = config;
  _db = await createAdapter(config);
  _db.exec(SCHEMA);
  try {
    _db.exec("ALTER TABLE job ADD COLUMN enhance INTEGER NOT NULL DEFAULT 0");
  } catch { /* 列已存在 */ }
  try {
    _db.exec("ALTER TABLE repo ADD COLUMN locked INTEGER NOT NULL DEFAULT 0");
  } catch { /* 列已存在 */ }
  // 双语 wiki：页面标题/概要/正文各保留中英两个版本
  for (const col of ["title_en", "summary_en", "content_md_en"]) {
    try {
      _db.exec(`ALTER TABLE wiki_page ADD COLUMN ${col} TEXT`);
    } catch { /* 列已存在 */ }
  }
  // 自动增量：记录上次生成时的仓库指纹与基线提交
  for (const col of ["git_head", "git_branch", "git_sync_state", "content_sig", "last_generated_at", "trigger_hash", "trigger_message", "pending_sig", "pending_head"]) {
    try { _db.exec(`ALTER TABLE repo ADD COLUMN ${col} TEXT`); } catch { /* 列已存在 */ }
  }
  try { _db.exec("ALTER TABLE repo ADD COLUMN auto_sync INTEGER NOT NULL DEFAULT 1"); } catch { /* 列已存在 */ }
  // 单知识库独立设置：模型覆盖、硬规则、Bot 绑定、Agent 工具、基线分支
  for (const col of ["model", "hard_rules", "bot_config", "agent_tools", "baseline_branch"]) {
    try { _db.exec(`ALTER TABLE repo ADD COLUMN ${col} TEXT`); } catch { /* 列已存在 */ }
  }
  // 机器人问答会话：单个问题单个处理，按引用 id 串联上下文
  _db.exec(`
    CREATE TABLE IF NOT EXISTS bot_session (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      repo_id INTEGER NOT NULL REFERENCES repo(id),
      provider TEXT NOT NULL,
      external_id TEXT,
      issue_ref TEXT,
      question TEXT NOT NULL,
      answer TEXT,
      state TEXT NOT NULL DEFAULT 'answered',
      options_json TEXT,
      chosen_option INTEGER,
      pr_url TEXT,
      error TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
  try { _db.exec("ALTER TABLE bot_session ADD COLUMN bot_id TEXT"); } catch { /* 列已存在 */ }
  return _db;
}

export function db(): DbAdapter {
  if (!_db) throw new Error("db not initialized");
  return _db;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS setting (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS repo (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('local','remote')),
  source_url TEXT,
  local_path TEXT,
  status TEXT NOT NULL DEFAULT 'new',        -- new|ingested|generating|ready|error
  locked INTEGER NOT NULL DEFAULT 0,         -- 1=锁定：禁止删除与重新生成
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS job (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repo_id INTEGER NOT NULL REFERENCES repo(id),
  kind TEXT NOT NULL CHECK (kind IN ('wiki','reindex','qa')),
  status TEXT NOT NULL DEFAULT 'queued',     -- queued|running|waiting_quota|model_expired|needs_attention|done|error|cancelled
  model TEXT,
  always_recommended INTEGER NOT NULL DEFAULT 0,
  enhance INTEGER NOT NULL DEFAULT 0,          -- 读取仓库现有 wiki 进行完善/升级
  progress_json TEXT NOT NULL DEFAULT '{}',
  error TEXT,
  resume_at TEXT,                            -- ISO 时间：额度等待到期点
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS job_step (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES job(id),
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL,                        -- ingest|structure|page|index
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',    -- pending|running|waiting_quota|model_expired|needs_attention|done|error|cancelled
  input TEXT,
  output TEXT,
  error TEXT,
  model TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS wiki_page (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repo_id INTEGER NOT NULL REFERENCES repo(id),
  page_key TEXT NOT NULL,
  title TEXT NOT NULL,
  parent_key TEXT,
  order_idx INTEGER NOT NULL DEFAULT 0,
  summary TEXT,
  file_refs TEXT,                            -- JSON array
  content_md TEXT,
  status TEXT NOT NULL DEFAULT 'planned',    -- planned|done|error
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(repo_id, page_key)
);
CREATE TABLE IF NOT EXISTS chunk (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  repo_id INTEGER NOT NULL REFERENCES repo(id),
  path TEXT NOT NULL,
  content TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chunk_repo ON chunk(repo_id);
CREATE TABLE IF NOT EXISTS chunk_embedding (
  chunk_id INTEGER PRIMARY KEY REFERENCES chunk(id),
  vec BLOB NOT NULL
);
CREATE VIRTUAL TABLE IF NOT EXISTS chunk_fts USING fts5(
  content, path,
  content='', contentless_delete=1  -- contentless 模式必须开 delete 支持否则清库报错
);
CREATE TABLE IF NOT EXISTS model_cache (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  fetched_at TEXT NOT NULL,
  models_json TEXT NOT NULL,
  recommended TEXT
);
`;

// ---------- helpers ----------

export function getSetting(key: string): string | null {
  const row = db().prepare("SELECT value FROM setting WHERE key=?").get(key);
  return row ? (row.value as string) : null;
}

export function setSetting(key: string, value: string) {
  db().prepare(
    "INSERT INTO setting(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
  ).run(key, value);
}

export function touch(
  table: "job" | "job_step",
  id: number,
  patch: Record<string, string | number | null>,
) {
  const cols = Object.keys(patch);
  const sets = cols.map((c) => `${c}=?`).join(", ");
  db().prepare(
    `UPDATE ${table} SET ${sets}, updated_at=datetime('now') WHERE id=?`,
  ).run(...cols.map((c) => patch[c]), id);
}

// ---------- FTS ----------

export function insertChunk(repoId: number, path: string, content: string): number {
  const res = db().prepare("INSERT INTO chunk(repo_id,path,content) VALUES(?,?,?)")
    .run(repoId, path, content);
  const id = Number(res.lastInsertRowid);
  db().prepare("INSERT INTO chunk_fts(rowid,content,path) VALUES(?,?,?)")
    .run(id, content, path);
  return id;
}

export function clearChunks(repoId: number) {
  const rows = db().prepare("SELECT id FROM chunk WHERE repo_id=?").all(repoId) as { id: number }[];
  db().prepare("DELETE FROM chunk WHERE repo_id=?").run(repoId);
  const del = db().prepare("DELETE FROM chunk_fts WHERE rowid=?");
  for (const r of rows) del.run(r.id);
}

export function ftsSearch(repoId: number, query: string, limit = 20) {
  // 安全处理查询串：FTS5 MATCH 语法字符会被引擎解析，直接包引号按短语处理，避免注入/报错。
  const safe = query.replace(/["*()]/g, " ").trim();
  if (!safe) return [];
  const terms = safe.split(/\s+/).slice(0, 8).map((t) => `"${t}"`).join(" OR ");
  return db().prepare(`
    SELECT c.id, c.repo_id, c.path, c.content,
           bm25(chunk_fts, 4.0, 1.0) AS rank
    FROM chunk_fts f JOIN chunk c ON c.id = f.rowid
    WHERE chunk_fts MATCH ? AND c.repo_id = ?
    ORDER BY rank LIMIT ?
  `).all(terms, repoId, limit);
}
