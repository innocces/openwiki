// 机器人入口：绑定校验 → 专业问答 → 可选修复 →（用户确认后）创建 PR/MR。
import { getSetting } from "../db.ts";
import { searchRepo } from "../search.ts";
import { analyzeQuestion, generateFix } from "./answer.ts";
import { getBotConfig, getGitHostConfig, repoForExternal } from "./config.ts";
import type { BotMessage } from "./adapters.ts";
import {
  createSession, getSession, parseChoice, pendingSession, renderAnswer, updateSession,
} from "./session.ts";
import { formatGitContext } from "../git/context.ts";
import { createPullRequest } from "../git/host.ts";

export async function handleBotMessage(msg: BotMessage): Promise<void> {
  const repoId = repoForExternal(msg.externalId);
  if (!repoId) {
    await msg.reply("未绑定知识库。请在 OpenWiki「Bot 协作」配置中把当前会话绑定到某个知识库。");
    return;
  }

  // 会话延续：仅当用户明确选择方案时才继续；否则一律视为新问题（一次性回答即停止）
  const pending = pendingSession(msg.externalId);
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

  const model = getSetting("recommended_model");
  if (!model) {
    await msg.reply("暂无可用模型，请先在 OpenWiki「模型管理」选择推荐模型。");
    return;
  }

  const hits = await searchRepo(repoId, msg.text, 12);
  const ctx = hits.map((h) => `[${h.path}]\n${h.content}`).join("\n---\n");
  const gitContext = formatGitContext(repoId, hits.map((h) => h.path));
  const style = getBotConfig().style;
  const analysis = await analyzeQuestion({
    model,
    repoName: `repo#${repoId}`,
    question: msg.text,
    context: ctx,
    gitContext,
    lang: msg.lang,
  });
  const answer = style === "concise"
    ? analysis.answer.split("\n").slice(0, 12).join("\n")
    : analysis.answer;

  const session = createSession({
    repoId,
    provider: msg.provider,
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
  const cfg = getGitHostConfig();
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
    const fix = await generateFix({
      model,
      repoName: `repo#${s.repo_id}`,
      question: s.question,
      option,
      context: ctx,
      gitContext: formatGitContext(s.repo_id, option.files.length ? option.files : hits.map((h) => h.path)),
      lang: "zh",
    });
    const pr = await createPullRequest({
      cfg,
      repoId: s.repo_id,
      branchSuffix: `fix-${sessionId}`,
      path: fix.path,
      content: fix.content,
      title: `[OpenWiki] ${option.title}`,
      description: `问题：${s.question}\n\n方案：${option.description}\n\n改动：${fix.summary}`,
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
