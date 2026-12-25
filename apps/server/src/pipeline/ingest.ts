// 仓库摄入：对应 deepwiki-open 的 repository.py。
// 本地路径 → repomix pack()；远程 URL → 浅克隆到数据目录再走本地管线。
// 一律使用 repomix 库（deno compile 后没有独立 deno 可供子进程调用）。
//
// Deno 兼容性说明（实测得出）：
//  - repomix 的 secretlint 安全检查（validateFileSafety）与 metrics 任务池（Tinypool）
//    在 Deno npm 兼容层下会静默挂起 → 注入自定义 validateFileSafety（自实现正则密钥扫描）
//    与 metrics stub，并禁用 compress（压缩也走 worker 池）。
//  - 其余阶段（searchFiles/collectFiles/轻量处理/输出生成）均正常。
import { loadFileConfig, mergeConfigs, buildCliConfig, pack } from "repomix";
import type { PackResult } from "repomix";
import { join } from "@std/path";
import { ensureDir } from "@std/fs";
import { cfg } from "../db.ts";

export interface IngestResult {
  localPath: string;
  packedPath: string;
  files: string[];
  tree: string;
  stats: { totalFiles: number; totalCharacters: number; totalTokens: number };
  suspicious: string[];
  readme: string | null;
  /** 仓库中已存在的 wiki 页（enhance 模式：完善/升级的对象） */
  existingWiki: { path: string; title: string; content: string }[];
}

/** 识别仓库里已有的 wiki 页面：docs/wiki/**、wiki/**、SUMMARY.md、docs/*.md（README 除外） */
const WIKI_FILE_PATTERNS = [
  /^docs\/wiki\/.*\.md$/i,
  /^wiki\/.*\.md$/i,
  /^docs\/[^/]+\.md$/i,
  /^(summary|toc|index)\.md$/i,
];

function isWikiFile(rel: string): boolean {
  if (/readme/i.test(rel)) return false;
  return WIKI_FILE_PATTERNS.some((re) => re.test(rel));
}

async function collectExistingWiki(localPath: string, files: string[]) {
  const out: { path: string; title: string; content: string }[] = [];
  for (const rel of files.filter(isWikiFile).slice(0, 12)) {
    const full = join(localPath, rel);
    if (!full.startsWith(localPath)) continue;
    try {
      const content = await Deno.readTextFile(full);
      const title = content.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? rel;
      out.push({ path: rel, title, content: content.slice(0, 6000) });
    } catch { /* 跳过 */ }
  }
  return out;
}

// 轻量密钥扫描（替代 Deno 下不可用的 secretlint）：覆盖常见高置信特征
const SECRET_PATTERNS: [string, RegExp][] = [
  ["PEM 私钥", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["AWS Access Key", /AKIA[0-9A-Z]{16}/],
  ["Slack Token", /xox[baprs]-[A-Za-z0-9-]{10,}/],
  ["GitHub Token(旧)", /ghp_[A-Za-z0-9]{36,}/],
  ["Stripe Key", /sk_live_[0-9a-zA-Z]{24,}/],
  ["Google API Key", /AIza[0-9A-Za-z\-_]{35}/],
];

async function validateFileSafetyStub(
  rawFiles: { path: string; content: string }[],
): Promise<{ safeFilePaths: string[]; suspiciousFilesResults: { filePath: string; reason: string }[] }> {
  const suspicious: { filePath: string; reason: string }[] = [];
  for (const f of rawFiles) {
    for (const [name, re] of SECRET_PATTERNS) {
      if (re.test(f.content)) {
        suspicious.push({ filePath: f.path, reason: name });
        break;
      }
    }
  }
  const suspiciousSet = new Set(suspicious.map((s) => s.filePath));
  return {
    safeFilePaths: rawFiles.map((f) => f.path).filter((p) => !suspiciousSet.has(p)),
    suspiciousFilesResults: suspicious,
  };
}

export async function ingestLocal(
  repoId: number,
  sourcePath: string,
  onProgress?: (msg: string) => void,
): Promise<IngestResult> {
  const outDir = join(cfg().dataDir, "repos", String(repoId));
  await ensureDir(outDir);
  const packedPath = join(outDir, "packed.xml");
  const cwd = outDir;

  const cliOptions = {
    output: packedPath,
    style: "xml" as const,
    compress: false, // 压缩走 worker 池，Deno 下挂起；我们按文件切片，不依赖压缩产物
    removeComments: false,
    fileSummary: true,
    directoryStructure: true,
    files: true,
    includeDiffs: false,
    includeLogs: false,
    quiet: true,
  };

  const cliConfig = buildCliConfig(cliOptions as never);
  const fileConfig = await loadFileConfig(cwd, null, { skipLocalConfig: true, skipGlobalConfig: true });
  const merged = mergeConfigs(cwd, fileConfig, cliConfig);

  const noopRunner = () => ({
    taskRunner: { run: async () => 0, cleanup: async () => {} },
    warmupPromise: Promise.resolve(),
  });

  const packResult = (await pack(
    [sourcePath],
    merged,
    (m: string) => onProgress?.(m),
    {
      createMetricsTaskRunner: noopRunner as never,
      validateFileSafety: validateFileSafetyStub as never,
    },
  )) as PackResult;

  // token 统计自己算（metrics stub 会导致 totalTokens=0）
  const { TokenCounter } = await import("repomix");
  let totalTokens = 0;
  try {
    const tc = new TokenCounter("o200k_base" as never);
    await tc.init();
    for (const f of packResult.processedFiles ?? []) {
      totalTokens += tc.countTokens(f.content, f.path);
    }
    tc.free();
  } catch { /* token 统计失败不影响主流程 */ }

  return buildResult(packResult, sourcePath, packedPath, totalTokens);
}

export async function ingestRemote(
  repoId: number,
  url: string,
  onProgress?: (msg: string) => void,
): Promise<IngestResult> {
  const cloneDir = join(cfg().dataDir, "repos", String(repoId), "repo");
  await ensureDir(cloneDir);
  let hasGit = false;
  try { hasGit = (await Deno.stat(join(cloneDir, ".git"))).isDirectory; } catch { /* 尚未克隆 */ }
  const runGit = async (args: string[], label: string) => {
    const out = await new Deno.Command("git", { args, stdout: "piped", stderr: "piped" }).output();
    if (!out.success) {
      throw new Error(`${label} 失败：${new TextDecoder().decode(out.stderr).slice(0, 500)}（私有仓库请先 clone 到本地再引入）`);
    }
  };
  if (hasGit) {
    // 已克隆过：更新到远端最新提交，避免重复 clone 因目录非空而失败
    onProgress?.("拉取远端最新提交…");
    await runGit(["-C", cloneDir, "fetch", "--depth", "1", "origin"], "git fetch");
    await runGit(["-C", cloneDir, "reset", "--hard", "FETCH_HEAD"], "git reset");
    await runGit(["-C", cloneDir, "clean", "-fd"], "git clean");
  } else {
    // 浅克隆即可生成 wiki；git 是 setup 必检项
    await runGit(["clone", "--depth", "1", url, cloneDir], "git clone");
  }
  return ingestLocal(repoId, cloneDir, onProgress);
}

async function buildResult(
  packResult: PackResult,
  localPath: string,
  packedPath: string,
  totalTokens: number,
): Promise<IngestResult> {
  const files = packResult.safeFilePaths ?? [];
  const tree = buildTree(files);
  const readme = await readReadme(localPath, files);
  const existingWiki = await collectExistingWiki(localPath, files);
  return {
    localPath,
    packedPath,
    files,
    tree,
    stats: {
      totalFiles: packResult.totalFiles,
      totalCharacters: packResult.totalCharacters,
      totalTokens,
    },
    suspicious: (packResult.suspiciousFilesResults ?? []).map(
      (s: { filePath?: string; reason?: string }) => `${s.filePath ?? "?"}（${s.reason ?? "疑似密钥"}）`,
    ),
    readme,
    existingWiki,
  };
}

/** 从文件路径列表构建目录树文本（structure 生成的主要上下文，参考 deepwiki-open） */
function buildTree(files: string[]): string {
  type Node = { name: string; children: Map<string, Node>; isFile: boolean };
  const root: Node = { name: "", children: new Map(), isFile: false };
  for (const f of files) {
    const parts = f.split("/").filter(Boolean);
    let cur = root;
    for (let i = 0; i < parts.length; i++) {
      const name = parts[i];
      const isFile = i === parts.length - 1;
      if (!cur.children.has(name)) {
        cur.children.set(name, { name, children: new Map(), isFile });
      }
      cur = cur.children.get(name)!;
    }
  }
  const lines: string[] = [];
  const walk = (n: Node, prefix: string) => {
    const entries = [...n.children.values()].sort((a, b) =>
      Number(b.isFile) - Number(a.isFile) || a.name.localeCompare(b.name)
    );
    for (const c of entries) {
      lines.push(`${prefix}${c.isFile ? c.name : c.name + "/"}`);
      if (!c.isFile) walk(c, prefix + "  ");
    }
  };
  walk(root, "");
  return lines.join("\n");
}

async function readReadme(localPath: string, files: string[]): Promise<string | null> {
  const readmePath = files.find((f) => /^readme(\.md|\.txt|)$/i.test(f.split("/").pop() ?? ""));
  if (!readmePath) return null;
  try {
    const full = join(localPath, readmePath);
    // 防路径逃逸
    if (!full.startsWith(localPath)) return null;
    const content = await Deno.readTextFile(full);
    return content.slice(0, 8000);
  } catch {
    return null;
  }
}

/** 分页生成用：按 file_refs 读取文件内容（截断保护） */
export async function readFilesCapped(
  localPath: string,
  refs: string[],
  perFileCap = 6000,
  totalCap = 48_000,
): Promise<string> {
  const parts: string[] = [];
  let total = 0;
  for (const ref of refs) {
    const full = join(localPath, ref);
    if (!full.startsWith(localPath)) continue; // 路径逃逸防护
    try {
      let content = await Deno.readTextFile(full);
      if (content.length > perFileCap) content = content.slice(0, perFileCap) + "\n…[截断]";
      if (total + content.length > totalCap) {
        parts.push(`<file path="${ref}">…[超出总上下文上限，已省略]</file>`);
        break;
      }
      total += content.length;
      parts.push(`<file path="${ref}">\n${content}\n</file>`);
    } catch { /* 文件消失等，跳过 */ }
  }
  return parts.join("\n");
}
