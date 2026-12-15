// 机器人问答：专业回答 + 问题判定 + 可选处理方案（单问题单会话）。
import { runTask, type RunTaskOptions } from "../llm/opencode.ts";

export interface FixOption {
  id: number;
  title: string;
  description: string;
  files: string[];
}

export interface Analysis {
  answer: string;
  issueDetected: boolean;
  options: FixOption[];
}

export interface FixResult {
  path: string;
  content: string;
  summary: string;
  analysis: string;
  rootCause: string;
  approach: string;
  scope: string;
  tests: string;
}

function stripFence(text: string): string {
  const m = text.trim().match(/```(?:json)?\s*([\s\S]*?)```/);
  return m ? m[1] : text.trim();
}

/** 一次性输出“专业回答 + 是否发现问题 + 若干处理方案” */
export async function analyzeQuestion(opts: {
  model: string;
  repoName: string;
  question: string;
  context: string;
  gitContext: string;
  lang: "zh" | "en";
  hardRules?: string[];
  onEvent?: RunTaskOptions["onEvent"];
}): Promise<Analysis> {
  const { model, repoName, question, context, gitContext, lang, onEvent } = opts;
  const rules = (opts.hardRules ?? []).filter(Boolean).map((r) => `- ${r}`).join("\n");
  const langLine = lang === "en"
    ? "Write the answer in English."
    : "用中文回答。";
  const prompt = `你是资深架构师与代码审查者，基于仓库「${repoName}」的源码片段与 git 历史回答用户问题。
只依据给出内容作答；证据不足时明确说明，不要臆造。${langLine}

${rules ? `## 必须遵守的硬规则（最高优先级）\n${rules}\n` : ""}
## 回答要求（专业）
1. 先给一句话结论，再分「证据」「代码引用」「相关提交」三段；引用必须带文件路径（能定位到行更好）。
2. 用代码块给出最小、可运行的示例或修改片段；不要贴大段无关源码。
3. 结合 git 提交推断“某次 xx 修改导致了什么”，引用 commit hash。
4. Markdown 输出，简洁但完整。

## 问题判定
若用户描述的是错误/缺陷/异常（如“页面出错了”“为什么失败”“报错”），issueDetected=true，并给出 1~3 个可执行的修复方案（标题、说明、涉及文件）；否则 issueDetected=false 且 options=[]。

## 输出格式（严格 JSON，不要其他文字）
{"answer":"Markdown 正文","issueDetected":true|false,"options":[{"id":1,"title":"...","description":"...","files":["path/to/file.ts"]}]}

## 检索片段
${context.slice(0, 36_000)}

${gitContext}

## 问题
${question}`;

  const r = await runTask({ model, prompt, onEvent });
  const raw = stripFence(r.text.startsWith("<<FAKE>>") ? r.text.slice(8) : r.text);
  try {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start < 0 || end <= start) throw new Error("no json");
    const j = JSON.parse(raw.slice(start, end + 1)) as {
      answer?: string;
      issueDetected?: boolean;
      options?: { id?: number; title?: string; description?: string; files?: string[] }[];
    };
    const answer = typeof j.answer === "string" ? j.answer.trim() : "";
    if (!answer) throw new Error("empty answer");
    const options = (Array.isArray(j.options) ? j.options : []).slice(0, 3).map((o, i) => ({
      id: Number(o.id ?? i + 1),
      title: String(o.title ?? `方案 ${i + 1}`),
      description: String(o.description ?? ""),
      files: Array.isArray(o.files) ? o.files.map(String).slice(0, 6) : [],
    }));
    return {
      answer,
      issueDetected: Boolean(j.issueDetected) && options.length > 0,
      options: Boolean(j.issueDetected) ? options : [],
    };
  } catch {
    // 模型未遵守 JSON：退化为纯文本回答，不给出方案（避免误触发改代码）
    return { answer: raw.slice(0, 20_000), issueDetected: false, options: [] };
  }
}

/** 用户确认方案后，生成最小补丁与结构化 PR/MR 说明 */
export async function generateFix(opts: {
  model: string;
  repoName: string;
  question: string;
  option: FixOption;
  context: string;
  gitContext: string;
  lang: "zh" | "en";
  hardRules?: string[];
  conventions?: string;
}): Promise<FixResult> {
  const rules = (opts.hardRules ?? []).filter(Boolean).map((r) => `- ${r}`).join("\n");
  const prompt = `你是资深工程师，针对仓库「${opts.repoName}」的问题编写最小修复。
问题：${opts.question}
选定方案：${opts.option.title} — ${opts.option.description}
涉及文件：${opts.option.files.join(", ") || "（按检索片段自行判断）"}

${rules ? `## 必须遵守的硬规则（最高优先级）\n${rules}\n` : ""}
${opts.conventions ? `## 项目开发约定（必须遵守，保持与现有代码风格一致）\n${opts.conventions.slice(0, 12_000)}\n` : ""}
## 相关源码与提交
${opts.context.slice(0, 24_000)}
${opts.gitContext}

## 输出格式（严格 JSON）
{
  "path":"仓库内相对路径",
  "content":"修改后的完整文件内容（或最小可替换段落，用 // ... 表示未改动部分）",
  "summary":"一句话说明改了什么",
  "analysis":"分析过程：如何定位到问题",
  "rootCause":"定位原因",
  "approach":"修改思路",
  "scope":"涉及范围（模块/文件/接口）",
  "tests":"回归测试建议（具体步骤与命令）"
}

${opts.lang === "en" ? "Write all prose fields in English." : "所有说明字段用中文，简洁专业。"}`;
  const r = await runTask({ model: opts.model, prompt });
  const raw = stripFence(r.text.startsWith("<<FAKE>>") ? r.text.slice(8) : r.text);
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("修复方案输出无法解析");
  const j = JSON.parse(raw.slice(start, end + 1)) as Partial<FixResult>;
  const path = String(j.path ?? "").replace(/^\/+/, "");
  if (!path || path.includes("..") || !j.content) throw new Error("修复方案缺少有效路径或内容");
  return {
    path,
    content: String(j.content),
    summary: String(j.summary ?? ""),
    analysis: String(j.analysis ?? ""),
    rootCause: String(j.rootCause ?? ""),
    approach: String(j.approach ?? ""),
    scope: String(j.scope ?? ""),
    tests: String(j.tests ?? ""),
  };
}
