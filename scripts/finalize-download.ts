// 下载页构建收尾：TanStack Start 的 SPA _shell.html 内含 bootstrap manifest，
// 但模块 script 未写入 HTML，这里按 manifest 注入并生成 index.html。
const SHELL = "cloudflare/public/_shell.html";
const INDEX = "cloudflare/public/index.html";

const html = await Deno.readTextFile(SHELL);
const m = /src:"(\/assets\/index-[^"]+\.js)"/.exec(html) ?? /"(\/assets\/index-[^"]+\.js)"/.exec(html);
if (!m) {
  console.error("!! 未在 _shell.html 中找到入口脚本，跳过注入");
  await Deno.writeTextFile(INDEX, html);
  Deno.exit(0);
}
const script = `<script type="module" async src="${m[1]}"></script>`;
const cssPaths = [...new Set(Array.from(html.matchAll(/(\/assets\/[^"']+\.css)/g), (x) => x[1]))];
const links = cssPaths.map((p) => `<link rel="stylesheet" href="${p}" />`).join("");
let out = html.includes("</body>") ? html.replace("</body>", `${script}</body>`) : html + script;
if (links) out = out.includes("</head>") ? out.replace("</head>", `${links}</head>`) : links + out;
await Deno.writeTextFile(INDEX, out);
console.log(`>> 已注入入口脚本 ${m[1]} 与 ${cssPaths.length} 个样式 → ${INDEX}`);
