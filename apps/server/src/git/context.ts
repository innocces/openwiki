// Git 上下文：从本地仓库读取近期提交，帮助回答“是哪次修改导致的”。
// 只读取仓库目录，不执行写操作；文件参数做路径白名单校验。
import { resolve } from "@std/path";
import { db } from "../db.ts";

export interface RepoSignature { head: string; branch: string; sig: string }

/** 判断 newHead 是否为 oldHead 的祖先（切回旧提交/旧分支） */
export function isAncestor(localPath: string, newHead: string, oldHead: string): boolean {
  if (!newHead || !oldHead || newHead === oldHead) return false;
  try {
    const o = new Deno.Command("git", {
      args: ["-C", resolve(localPath), "merge-base", "--is-ancestor", newHead, oldHead],
      stdout: "null", stderr: "null",
    }).outputSync();
    return o.success;
  } catch { return false; }
}

/** 两个提交是否存在共同祖先；无共同祖先视为分叉，自动增量需暂停 */
export function hasCommonAncestor(localPath: string, a: string, b: string): boolean {
  if (!a || !b) return false;
  try {
    const o = new Deno.Command("git", {
      args: ["-C", resolve(localPath), "merge-base", a, b],
      stdout: "piped", stderr: "null",
    }).outputSync();
    return o.success && new TextDecoder().decode(o.stdout).trim().length > 0;
  } catch { return false; }
}

/** 仓库内容指纹：优先 git HEAD，否则按文件路径+mtime+size 生成 */
export function repoSignature(localPath: string): RepoSignature {
  const root = resolve(localPath);
  const gitOut = (args: string[]) => {
    try {
      const o = new Deno.Command("git", { args: ["-C", root, ...args], stdout: "piped", stderr: "null" }).outputSync();
      return o.success ? new TextDecoder().decode(o.stdout).trim() : "";
    } catch { return ""; }
  };
  const head = gitOut(["rev-parse", "HEAD"]);
  const branch = gitOut(["rev-parse", "--abbrev-ref", "HEAD"]);
  const entries: string[] = [];
  const walk = (dir: string, rel: string, depth: number) => {
    if (depth > 3 || entries.length >= 800) return;
    try {
      for (const e of Deno.readDirSync(dir)) {
        if (["node_modules", ".git", "target", "dist", ".wrangler"].includes(e.name)) continue;
        const child = resolve(dir, e.name);
        const childRel = rel ? `${rel}/${e.name}` : e.name;
        try {
          const st = Deno.statSync(child);
          if (st.isDirectory) walk(child, childRel, depth + 1);
          else entries.push(`${childRel}:${st.mtime?.getTime() ?? 0}:${st.size}`);
        } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
  };
  walk(root, "", 0);
  entries.sort();
  let h = 2166136261;
  for (const ch of entries.join("|")) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  const sig = `${head || "nogit"}-${(h >>> 0).toString(16)}-${entries.length}`;
  return { head, branch, sig };
}

export interface GitMeta {
  branch: string;
  commit: string;
  defaultBranch: string;
  baseline: string;
  branchStyle: string;
}

/** 摄入时采集当前提交/分支/基线，供机器人创建 PR/MR 时沿用 */
export function captureGitMeta(localPath: string): GitMeta {
  const root = resolve(localPath);
  const run = (args: string[]) => {
    try {
      const o = new Deno.Command("git", { args: ["-C", root, ...args], stdout: "piped", stderr: "null" }).outputSync();
      return o.success ? new TextDecoder().decode(o.stdout).trim() : "";
    } catch { return ""; }
  };
  const branch = run(["rev-parse", "--abbrev-ref", "HEAD"]);
  const commit = run(["rev-parse", "HEAD"]);
  const defaultBranch = run(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]).replace(/^origin\//, "") || "main";
  const recent = run(["log", "--pretty=format:%s", "-n", "30"])
    .split("\n").filter(Boolean).slice(0, 12);
  const branchStyle = recent.some((s) => /^feat|^fix|^feat\(|^fix\(/i.test(s)) ? "conventional" : "freeform";
  return { branch, commit, defaultBranch, baseline: commit, branchStyle };
}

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

/** 读取仓库的开发约定文件，注入修复 prompt 保证风格一致 */
export function projectConventions(repoId: number): string {
  const repo = db().prepare("SELECT local_path FROM repo WHERE id=?").get(repoId) as
    | { local_path: string | null }
    | undefined;
  if (!repo?.local_path) return "";
  const parts: string[] = [];
  for (const name of ["CLAUDE.md", "AGENTS.md", ".cursorrules", "CONTRIBUTING.md"]) {
    try {
      const text = Deno.readTextFileSync(resolve(repo.local_path, name));
      parts.push(`### ${name}\n${text.slice(0, 5000)}`);
    } catch { /* 文件不存在 */ }
  }
  return parts.join("\n\n");
}

export function formatGitContext(repoId: number, files: string[]): string {
  const commits = commitsForFiles(repoId, files);
  if (!commits.length) return "";
  return [
    "## 相关提交（来自本仓库 git 历史，可用于推断某次修改）",
    ...commits.map((c) => `- ${c.hash} ${c.date} ${c.subject}`),
  ].join("\n");
}
