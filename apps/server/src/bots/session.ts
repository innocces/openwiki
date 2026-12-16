// 机器人会话：单个问题单个处理；一次性回答后停止，仅在用户明确确认时继续。
import { db } from "../db.ts";
import type { FixOption } from "./answer.ts";

export type SessionState = "answered" | "awaiting_confirm" | "creating" | "pr_created" | "stopped" | "error";

export interface BotSession {
  id: number;
  repo_id: number;
  provider: string;
  bot_id: string | null;
  external_id: string | null;
  issue_ref: string | null;
  question: string;
  answer: string | null;
  state: SessionState;
  options: FixOption[];
  chosen_option: number | null;
  pr_url: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

function row(r: Record<string, unknown>): BotSession {
  let options: FixOption[] = [];
  try { options = JSON.parse(String(r.options_json ?? "[]")) as FixOption[]; } catch { /* ignore */ }
  return {
    id: Number(r.id), repo_id: Number(r.repo_id), provider: String(r.provider),
    bot_id: r.bot_id ? String(r.bot_id) : null,
    external_id: r.external_id ? String(r.external_id) : null,
    issue_ref: r.issue_ref ? String(r.issue_ref) : null,
    question: String(r.question), answer: r.answer ? String(r.answer) : null,
    state: String(r.state) as SessionState, options,
    chosen_option: r.chosen_option ? Number(r.chosen_option) : null,
    pr_url: r.pr_url ? String(r.pr_url) : null,
    error: r.error ? String(r.error) : null,
    created_at: String(r.created_at), updated_at: String(r.updated_at),
  };
}

export function createSession(opts: {
  repoId: number; provider: string; botId?: string; externalId: string; issueRef: string;
  question: string; answer: string; options: FixOption[];
}): BotSession {
  const state: SessionState = opts.options.length ? "awaiting_confirm" : "answered";
  const r = db().prepare(`
    INSERT INTO bot_session(repo_id, provider, bot_id, external_id, issue_ref, question, answer, state, options_json)
    VALUES(?,?,?,?,?,?,?,?,?)
  `).run(
    opts.repoId, opts.provider, opts.botId ?? null, opts.externalId, opts.issueRef, opts.question, opts.answer,
    state, JSON.stringify(opts.options),
  );
  return getSession(Number(r.lastInsertRowid))!;
}

export function getSession(id: number): BotSession | null {
  const r = db().prepare("SELECT * FROM bot_session WHERE id=?").get(id);
  return r ? row(r) : null;
}

export function listSessions(repoId?: number, limit = 50): BotSession[] {
  const rows = repoId
    ? db().prepare("SELECT * FROM bot_session WHERE repo_id=? ORDER BY id DESC LIMIT ?").all(repoId, limit)
    : db().prepare("SELECT * FROM bot_session ORDER BY id DESC LIMIT ?").all(limit);
  return rows.map(row);
}

/** 同一会话里最近一个等待确认的问题（仅处理一个，超时或已结束则不再继续） */
/** 同一会话里的未结束问题；按机器人隔离，避免多个机器人串上下文 */
export function pendingSession(externalId: string, botId?: string): BotSession | null {
  const botClause = botId ? "AND bot_id=?" : "AND bot_id IS NULL";
  const params: unknown[] = [externalId];
  if (botId) params.push(botId);
  const r = db().prepare(`
    SELECT * FROM bot_session WHERE external_id=? ${botClause}
      AND state IN ('answered','awaiting_confirm','creating')
      AND created_at >= datetime('now','-30 minutes') ORDER BY id DESC LIMIT 1
  `).get(...params);
  return r ? row(r) : null;
}

export function updateSession(id: number, patch: Partial<{
  state: SessionState; chosen_option: number; pr_url: string; error: string; answer: string;
}>): void {
  const sets: string[] = [];
  const vals: unknown[] = [];
  for (const [k, v] of Object.entries(patch)) {
    sets.push(`${k}=?`);
    vals.push(v);
  }
  if (!sets.length) return;
  sets.push("updated_at=datetime('now')");
  vals.push(id);
  db().prepare(`UPDATE bot_session SET ${sets.join(",")} WHERE id=?`).run(...vals);
}

/** 从回复文本中解析方案编号；无明确确认返回 null */
export function parseChoice(text: string, optionCount: number): number | null {
  const t = text.trim().toLowerCase();
  let m = /^(?:方案|option|选择)?\s*([1-9])/.exec(t);
  if (m) {
    const n = Number(m[1]);
    return n >= 1 && n <= optionCount ? n : null;
  }
  m = /(?:确认|创建|提交|执行|apply|create)\s*(?:pr|mr|方案)?\s*([1-9])?/.exec(t);
  if (m) return m[1] ? Math.min(Number(m[1]), optionCount) : 1;
  if (/^(?:确认|创建 pr|创建 mr|执行|apply|create pr|create mr|yes|ok)$/.test(t)) return 1;
  return null;
}

export function renderAnswer(s: BotSession): string {
  const head = `**问题 #${s.id}**（${s.provider}）\n\n${s.answer ?? ""}`;
  if (!s.options.length) return head;
  return [
    head,
    "",
    "**可选处理方案**（每个问题只处理一个；回复方案编号后继续，否则到此结束）：",
    ...s.options.map((o) => `${o.id}. ${o.title} — ${o.description}${o.files.length ? `\n   涉及：${o.files.join(", ")}` : ""}`),
  ].join("\n");
}
