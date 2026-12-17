// LLM 任务封装：prompt 构造 + 输出校验。prompt 设计参考 deepwiki-open 的
// prompts.py / generator.json 模式（结构生成 → 分页生成两段式）。
import { runTask, type RunTaskOptions } from "../llm/opencode.ts";

export interface PagePlan {
  key: string; // 稳定标识，如 "architecture-overview"
  title: string;
  title_en?: string;
  parent_key: string | null;
  summary: string;
  summary_en?: string;
  file_refs: string[];
}

/** 一页的中英双语文案 */
export interface PageContent { zh: string; en: string }

export interface ExistingWikiPage { path: string; title: string; content: string }

export async function generateStructure(
  model: string,
  repoName: string,
  tree: string,
  readme: string | null,
  existingWiki: ExistingWikiPage[] = [],
  onEvent?: RunTaskOptions["onEvent"],
): Promise<PagePlan[]> {
  const enhanceBlock = existingWiki.length
    ? `
## 重要：仓库中已存在一份 wiki
以下是现有 wiki 的页面（路径/标题/内容节选）。本次任务是**完善与升级**：
1. 保留现有结构中合理与优质的部分（沿用其语义化的 key 便于对应升级）；
2. 补齐遗漏的主题与空白章节；
3. 更新过时、错误或过于简略的内容；
4. 输出的 pages 中，对应已有页面的条目请在 summary 前加「[升级]」标记，新增页面加「[新增]」。

现有 wiki 内容：
${existingWiki.map((w) => `<existing-page path="${w.path}" title="${w.title}">
${w.content}
</existing-page>`).join("\n\n")}
`
    : "";
  const prompt = `你是资深软件架构师。下面是仓库「${repoName}」的文件树${readme ? "和 README 摘要" : ""}。
请设计一个 DeepWiki 风格的技术文档结构。
${enhanceBlock}

要求：
1. 6~14 个页面，覆盖：总体介绍/架构概览/核心模块/数据流/关键机制/部署或使用。
2. 每个 page 含：key(kebab-case 稳定标识)、title(中文)、title_en(英文)、parent_key(顶级页为 null)、summary(中文一句话概括)、summary_en(英文一句话概括)、file_refs(该页应引用的仓库文件相对路径数组，来自文件树，最多 12 个)。
3. 只输出 JSON，不要任何其他文字。格式：
{"pages":[{"key":"...","title":"中文标题","title_en":"English title","parent_key":null,"summary":"中文概要","summary_en":"English summary","file_refs":["..."]}]}

文件树：
\`\`\`
${tree.slice(0, 12000)}
\`\`\`
${readme ? `\nREADME 摘要：\n${readme.slice(0, 4000)}\n` : ""}
`;

  const r = await runTask({ model, prompt, onEvent });
  const plans = parsePlansJson(r.text);
  if (!plans.length) {
    throw new Error(`结构生成输出无法解析为 JSON（model=${model}）。原始输出前 300 字：${r.text.slice(0, 300)}`);
  }
  return plans;
}

function parsePlansJson(text: string): PagePlan[] {
  let t = text.trim();
  // 剥离 ```json 围栏与前后噪声，取第一个 { 到最后一个 }
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) t = fence[1];
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return [];
  try {
    const j = JSON.parse(t.slice(start, end + 1));
    const pages = Array.isArray(j) ? j : j.pages;
    if (!Array.isArray(pages)) return [];
    return pages
      .filter((p: unknown) => {
        const o = p as Record<string, unknown>;
        return typeof o.key === "string" && typeof o.title === "string";
      })
      .map((p: Record<string, unknown>) => ({
        key: String(p.key),
        title: String(p.title),
        title_en: p.title_en ? String(p.title_en) : String(p.title),
        parent_key: p.parent_key === null || p.parent_key === undefined ? null : String(p.parent_key),
        summary: String(p.summary ?? ""),
        summary_en: p.summary_en ? String(p.summary_en) : String(p.summary ?? ""),
        file_refs: Array.isArray(p.file_refs) ? p.file_refs.map(String).slice(0, 12) : [],
      }));
  } catch {
    return [];
  }
}

export async function generatePage(
  model: string,
  repoName: string,
  page: PagePlan,
  fileContents: string,
  parentSummaries: string[],
  existingOriginal: string | null = null,
  onEvent?: RunTaskOptions["onEvent"],
): Promise<PageContent> {
  const prompt = `你是技术文档作者，为仓库「${repoName}」撰写 wiki 页面。

## 本页信息
- 标题：${page.title}
- 概要：${page.summary}
- 上级章节要点：
${parentSummaries.map((s) => `- ${s}`).join("\n") || "（无，顶级页面）"}

## 相关源码（已按需截断）
${fileContents || "（未提供源码，请基于概要谨慎撰写并标注存疑）"}

${existingOriginal ? `## 现有页面原文（升级参考：保留其优点，修正与充实，不要推倒重来）
<existing-original>
${existingOriginal}
</existing-original>

## 要求
1. 在原文基础上升级完善，不要推倒重来。` : "## 要求\n1. 输出全新的页面正文。"}
2. 输出 Markdown，**分别提供中文与英文两个版本**，代码/标识符保留原文。
3. 用 Mermaid 图解释至少一处流程或结构（\`\`\`mermaid 代码块）。
4. 引用源码时给出文件路径。
5. 篇幅 400~1200 字，不臆造不存在的文件或函数。
6. 先输出中文正文，再输出英文正文，严格用下面的标记分隔，不要输出任何额外解说：
<<<ZH>>>
（中文 Markdown 正文）
<<<EN>>>
（English Markdown body）
<<<END>>>`;

  const r = await runTask({ model, prompt, onEvent });
  return parsePageContent(stripFakePrefix(r.text));
}

function parsePageContent(text: string): PageContent {
  const zhMatch = /<<<ZH>>>\s*([\s\S]*?)<<<EN>>>/.exec(text);
  const enMatch = /<<<EN>>>\s*([\s\S]*?)(?:<<<END>>>|$)/.exec(text);
  const zh = (zhMatch?.[1] ?? text).trim();
  const en = (enMatch?.[1] ?? "").trim();
  if (zh.length < 50) throw new Error(`页面生成输出过短（${zh.length} 字符）`);
  return { zh, en: en.length >= 50 ? en : "" };
}

export async function answerQuestion(
  model: string,
  repoName: string,
  question: string,
  contextChunks: string,
  lang: "zh" | "en" = "zh",
  onEvent?: RunTaskOptions["onEvent"],
  hardRules: string[] = [],
  deep = false,
): Promise<string> {
  const rules = hardRules.filter(Boolean).map((r) => `- ${r}`).join("\n");
  const prompt = `基于以下从仓库「${repoName}」检索到的源码片段回答问题。
只依据给出内容作答，内容不足时明确说明。引用来源时给出文件路径。${
    lang === "en" ? "Answer in English." : "用中文回答。"
  }

${rules ? `## 必须遵守的硬规则（最高优先级）\n${rules}\n` : ""}
${deep ? `## 深度研究模式
输出结构化报告，依次包含：## 结论 / ## 背景与范围 / ## 关键证据（文件:行）/ ## 相关提交（hash 与说明）/ ## 风险与待确认问题 / ## 建议的下一步。每个结论必须有检索片段或 git 记录支撑；不足时明确标注「证据不足」。` : ""}
## 检索片段
${contextChunks.slice(0, 40_000)}

## 问题
${question}`;

  const r = await runTask({ model, prompt, onEvent });
  return stripFakePrefix(r.text);
}

function stripFakePrefix(text: string): string {
  return text.startsWith("<<FAKE>>") ? text.slice(8).trim() : text;
}
