// 机器人入口：绑定校验 → 专业问答 → 可选修复 →（用户确认后）创建 PR/MR。
import { db, getSetting } from "../db.ts";
import { searchRepo, searchAll } from "../search.ts";
import { analyzeQuestion, generateFix } from "./answer.ts";
import { getBotConfig, getGitHostConfig, repoForExternal } from "./config.ts";
import type { BotMessage } from "./adapters.ts";
import {
  createSession, getSession, parseChoice, pendingSession, renderAnswer, updateSession,
} from "./session.ts";
import { formatGitContext, projectConventions } from "../git/context.ts";
import { createPullRequest } from "../git/host.ts";

export async function handleBotMessage(msg: BotMessage): Promise<void> {
  const cfg = await getBotConfig();
  const bot = cfg.bots.find((b) => b.id === msg.botId);
  const repoId = await repoForExternal(msg.externalId, msg.botId);
  const globalScope = bot?.scope === "global";
  if (!repoId && !globalScope) {
    await msg.reply("未绑定知识库。请在 OpenWiki「Bot 协作」配置中把当前会话绑定到某个知识库。");
    return;
  }
  // 全能机器人跨库检索，但会话仍需归属一个知识库（用于记录与后续修复）
  const firstRepo = db().prepare("SELECT id FROM repo WHERE status='ready' ORDER BY id LIMIT 1").get() as
    | { id: number }
    | undefined;
  const effectiveRepo = repoId ?? firstRepo?.id ?? 0;

  // 会话延续：仅当用户明确选择方案时才继续；否则一律视为新问题（一次性回答即停止）
  const pending = pendingSession(msg.externalId, msg.botId);
  if (pending?.options.length) {
    const choice = parseChoice(msg.text, pending.options.length);
    if (choice) {
      await confirmFix(pending.id, choice, (text) => msg.reply(text));
      return;
    }
    if (/^(停止|取消|结束|stop|cancel)$/i.test(msg.text.trim())) {
      updateSession(pending.id, { state: "stopped" });
      await msg.reply("已结束本次问题，不会影响代码。");
      return;
    }
  }

  const repoSettings = effectiveRepo ? db().prepare("SELECT model, hard_rules, bot_config FROM repo WHERE id=?").get(effectiveRepo) as
    | { model: string | null; hard_rules: string | null; bot_config: string | null }
    | undefined : undefined;
  let repoBot: Record<string, unknown> = {};
  try { repoBot = JSON.parse(repoSettings?.bot_config ?? "{}") as Record<string, unknown>; } catch { /* ignore */ }
  const repoRules = (() => { try { const a = JSON.parse(repoSettings?.hard_rules ?? "[]"); return Array.isArray(a) ? a.map(String) : []; } catch { return []; } })();
  const model = bot?.model || String(repoBot.model ?? "") || repoSettings?.model || getSetting("recommended_model");
  if (!model) {
    await msg.reply("暂无可用模型，请先在 OpenWiki「模型管理」选择推荐模型。");
    return;
  }

  await msg.status("正在检索知识库并分析问题…").catch(() => {});
  const hits = globalScope ? await searchAll(msg.text, 12) : await searchRepo(effectiveRepo, msg.text, 12);
  const ctx = hits.map((h) =>
    `[${globalScope && h.repoName ? `${h.repoName}/` : ""}${h.path}]\n${h.content}`
  ).join("\n---\n");
  const gitContext = effectiveRepo ? formatGitContext(effectiveRepo, hits.map((h) => h.path)) : "";
  const analysis = await analyzeQuestion({
    model,
    repoName: globalScope ? "全部知识库" : `repo#${effectiveRepo}`,
    question: msg.text,
    context: ctx,
    gitContext,
    lang: msg.lang,
    hardRules: [...cfg.hardRules, ...repoRules],
  });
  const answer = cfg.style === "concise"
    ? analysis.answer.split("\n").slice(0, 12).join("\n")
    : analysis.answer;

  const session = createSession({
    repoId: effectiveRepo,
    provider: msg.provider,
    botId: msg.botId,
    externalId: msg.externalId,
    issueRef: msg.issueRef,
    question: msg.text,
    answer,
    options: analysis.options,
  });
  await msg.reply(renderAnswer(session));
}

export async function confirmFix(
  sessionId: number,
  choice: number,
  reply: (text: string) => Promise<void> = async () => {},
): Promise<{ ok: boolean; message: string; url?: string }> {
  const s = getSession(sessionId);
  const option = s?.options.find((o) => o.id === choice);
  if (!s || !option) {
    const message = "方案不存在，请重新提问。";
    await reply(message);
    return { ok: false, message };
  }
  const cfg = await getGitHostConfig();
  if (!cfg) {
    const message = "未配置 Git 托管（GitHub/GitLab），无法创建 PR/MR。";
    await reply(message);
    return { ok: false, message };
  }
  updateSession(sessionId, { state: "creating", chosen_option: choice });
  try {
    const model = getSetting("recommended_model");
    if (!model) throw new Error("无可用模型");
    const hits = await searchRepo(s.repo_id, s.question, 12);
    const ctx = hits.map((h) => `[${h.path}]\n${h.content}`).join("\n---\n");
    const botCfg = await getBotConfig();
    const botModel = botCfg.bots.find((b) => b.id === s.bot_id)?.model;
    const fix = await generateFix({
      model: botModel || model,
      repoName: `repo#${s.repo_id}`,
      question: s.question,
      option,
      context: ctx,
      gitContext: formatGitContext(s.repo_id, option.files.length ? option.files : hits.map((h) => h.path)),
      lang: "zh",
      hardRules: botCfg.hardRules,
      conventions: projectConventions(s.repo_id),
    });
    const description = [
      `## 问题来源`,
      `机器人（${s.provider}，会话 #${s.id}）收到提问：${s.question}`,
      `## 分析过程`, fix.analysis || "见下方定位原因与实现。",
      `## 定位原因`, fix.rootCause || fix.summary,
      `## 修改思路`, fix.approach || option.description,
      `## 最终实现`, `${fix.summary}\n改动文件：\`${fix.path}\``,
      `## 涉及范围`, fix.scope || fix.path,
      `## 回归测试建议`, fix.tests || "请按项目现有测试命令回归，并人工复核差异。",
      `## 会话上下文`, `原回答：\n${(s.answer ?? "").slice(0, 2000)}`,
      `\n> 由 OpenWiki 基于知识库问答生成，请人工复核后合并。`,
    ].join("\n\n");
    const pr = await createPullRequest({
      cfg,
      repoId: s.repo_id,
      branchSuffix: `fix-${sessionId}`,
      path: fix.path,
      content: fix.content,
      title: `[OpenWiki] ${option.title}`,
      description,
    });
    updateSession(sessionId, { state: "pr_created", pr_url: pr.url });
    const message = `已创建 ${cfg.provider === "github" ? "PR" : "MR"}：${pr.url}\n分支：\`${pr.branch}\`\n请人工复核后合并。`;
    await reply(message);
    return { ok: true, message, url: pr.url };
  } catch (e) {
    const err = (e as Error).message;
    updateSession(sessionId, { state: "error", error: err });
    const message = `创建失败：${err}`;
    await reply(message);
    return { ok: false, message };
  }
}
