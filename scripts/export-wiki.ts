// 导出指定仓库的 wiki 页面为 markdown 文件（用于 docs/example-wiki 提交为示例）。
// 用法：deno run -A scripts/export-wiki.ts <dataDir> <repoId> <outDir>
const [dataDir, repoId, outDir] = Deno.args;
if (!dataDir || !repoId || !outDir) {
  console.error("用法: deno run -A scripts/export-wiki.ts <dataDir> <repoId> <outDir>");
  Deno.exit(1);
}

const { DatabaseSync } = await import("node:sqlite");
const db = new DatabaseSync(`${dataDir}/openwiki.db`);

const pages = db.prepare(
  "SELECT page_key, title, parent_key, order_idx, summary, content_md FROM wiki_page WHERE repo_id=? AND status='done' ORDER BY order_idx",
).all(Number(repoId)) as {
  page_key: string; title: string; parent_key: string | null;
  order_idx: number; summary: string | null; content_md: string | null;
}[];

if (!pages.length) {
  console.error("!! 该仓库没有已完成的页面");
  Deno.exit(2);
}

await Deno.mkdir(outDir, { recursive: true });

// 目录 + 页面文件
const toc: string[] = [
  "# OpenWiki 示例输出",
  "",
  "> 本目录是 OpenWiki 对本仓库自身运行生成管线的示例输出（fake 模式演示内容），由 `scripts/export-wiki.ts` 导出。",
  "> This directory is OpenWiki's example output for this very repository (fake-mode demo content).",
  "",
  "| # | 页面 | 说明 |",
  "|---|---|---|",
];
let n = 0;
for (const p of pages) {
  n++;
  const file = `${String(n).padStart(2, "0")}-${p.page_key}.md`;
  await Deno.writeTextFile(`${outDir}/${file}`, p.content_md ?? "");
  toc.push(`| ${n} | [${p.title}](${file}) | ${p.summary ?? ""} |`);
}
await Deno.writeTextFile(`${outDir}/README.md`, toc.join("\n") + "\n");
console.log(`>> 导出 ${pages.length} 页到 ${outDir}`);
