// Git 上下文：从本地仓库读取近期提交，帮助回答“是哪次修改导致的”。
// 只读取仓库目录，不执行写操作；文件参数做路径白名单校验。
import { resolve } from "@std/path";
import { db } from "../db.ts";

export interface CommitInfo {
  hash: string;
  date: string;
  subject: string;
}

/** 取与给定文件相关的近期提交（最多 8 条） */
export function commitsForFiles(repoId: number, files: string[]): CommitInfo[] {
  const repo = db().prepare("SELECT local_path FROM repo WHERE id=?").get(repoId) as
    | { local_path: string | null }
    | undefined;
  if (!repo?.local_path) return [];
  const root = resolve(repo.local_path);
  const safe = files
    .filter((f) => typeof f === "string" && f.length > 0 && !f.includes(".."))
    .map((f) => f.replace(/^\/+/, ""))
    .slice(0, 8);
  const args = ["-C", root, "log", "--date=short", "--pretty=format:%h%x1f%ad%x1f%s", "-n", "8"];
  if (safe.length) args.push("--", ...safe);
  try {
    const out = new Deno.Command("git", { args, stdout: "piped", stderr: "null" }).outputSync();
    if (!out.success) return [];
    return new TextDecoder().decode(out.stdout).split("\n").filter(Boolean).map((line) => {
      const [hash, date, ...rest] = line.split("\x1f");
      return { hash, date, subject: rest.join("\x1f") };
    });
  } catch {
    return [];
  }
}

/** 最近提交概览（无文件过滤时） */
export function recentCommits(repoId: number, n = 12): CommitInfo[] {
  return commitsForFiles(repoId, []).slice(0, n);
}

export function formatGitContext(repoId: number, files: string[]): string {
  const commits = commitsForFiles(repoId, files);
  if (!commits.length) return "";
  return [
    "## 相关提交（来自本仓库 git 历史，可用于推断某次修改）",
    ...commits.map((c) => `- ${c.hash} ${c.date} ${c.subject}`),
  ].join("\n");
}
