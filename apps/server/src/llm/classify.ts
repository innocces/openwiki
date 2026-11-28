// 错误分类：决定任务命运（重试 / 等额度重置 / 等用户换模型 / 失败）。
// 免费档限额数未公布，只能靠错误文案实测分类（设计文档 §3.3）。
export type ErrClass = "quota_exhausted" | "model_expired" | "transient" | "fatal";

const QUOTA_PATTERNS = [
  /usage limit/i,
  /free (tier )?limit/i,
  /limit (has been )?(reached|exceeded)/i,
  /quota/i,
  /rate limit/i,
  /\b429\b/,
  /cool[- ]?down/i,
  /too many requests/i,
];

const MODEL_EXPIRED_PATTERNS = [
  /model .* not (found|available|exist)/i,
  /invalid model/i,
  /unknown model/i,
  /no longer (available|supported)/i,
  /deprecated/i,
  /\b404\b.*model/i,
];

const TRANSIENT_PATTERNS = [
  /timeout|timed? ?out/i,
  /econnreset|socket hang up|connection reset/i,
  /\b5\d\d\b/,
  /overloaded/i,
  /temporarily/i,
  /fetch failed/i,
];

export function classifyError(text: string): ErrClass {
  for (const p of QUOTA_PATTERNS) if (p.test(text)) return "quota_exhausted";
  for (const p of MODEL_EXPIRED_PATTERNS) if (p.test(text)) return "model_expired";
  for (const p of TRANSIENT_PATTERNS) if (p.test(text)) return "transient";
  return "fatal";
}

/** 下一个额度重置时刻（00:00 UTC）的 ISO 串 */
export function nextQuotaResetIso(now = new Date()): string {
  const dayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const next = now.getTime() > dayStart ? dayStart + 86_400_000 : dayStart;
  return new Date(next).toISOString();
}
