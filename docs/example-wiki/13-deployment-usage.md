# 部署与使用

OpenWiki 有四个可独立构建、独立发布的产物：Deno 服务端（`apps/server`）、Vite 前端（`apps/web`）、Tauri 桌面壳（`src-tauri`）和下载站（`apps/download` + `cloudflare`）。日常开发用前两个，用户拿到的是第三个，宣传入口是第四个。

```mermaid
flowchart TD
  subgraph Dev["本地开发"]
    A1["deno install"] --> A2["deno task server:dev<br/>OpenWiki Server :随机端口/OPENWIKI_PORT"]
    A1 --> A3["deno task web:dev<br/>Vite :5173 代理到服务端"]
  end

  subgraph Desktop["桌面打包"]
    B1["./scripts/build-sidecar.sh<br/>deno compile → src-tauri/openwiki-server-&lt;triple&gt;"]
    B2["deno task web:build → apps/web/dist"]
    B3["cargo build / tauri-action"]
    B1 --> B3
    B2 --> B3
  end

  subgraph Download["下载页"]
    C1["deno task --cwd apps/download build"]
    C2["cp → cloudflare/public"]
    C3["scripts/finalize-download.ts<br/>注入入口 script 与 CSS"]
    C1 --> C2 --> C3
  end

  Desktop --> D["tag v* → release.yml<br/>多平台产物 + latest.json"]
  Download --> E["wrangler deploy<br/>Worker + Assets + R2"]
```

## 本地开发：Deno 服务 + Vite 前端

先 `deno install` 安装 npm 依赖（根 `deno.json` 设为 `nodeModulesDir: auto`，workspace 含 `apps/server`、`apps/web`、`apps/download`）。随后 `deno task server:dev` 以 `--watch` 启动 `apps/server/main.ts`，`deno task web:dev` 在 5173 端口起 Vite 并代理到服务端。

服务端配置集中在 `apps/server/src/config.ts`：`OPENWIKI_PORT` 缺省为 `0`（随机可用端口），`OPENWIKI_HOST` 默认 `127.0.0.1`，`OPENWIKI_DATA_DIR` 指定数据目录，`OPENWIKI_DB_BACKEND` 选择 SQLite / PostgreSQL / D1。

无额度调试用 `OPENWIKI_FAKE_LLM=1`；`OPENWIKI_FAKE_QUOTA_FAIL=N` 注入前 N 次额度错误以验证「暂停→重置→续跑」；`OPENWIKI_FAKE_MODEL_FAIL=1` 注入模型失效分支（见 `apps/server/src/llm/opencode.ts`）。后端 e2e 走 `deno task server:test`，即 `apps/server/deno.json` 中的 `deno test -A --no-check test/*.e2e.ts`，全部基于 fake LLM，不消耗额度。

## 桌面打包

`scripts/build-sidecar.sh` 先用 `deno compile -A` 把 `apps/server/main.ts` 编译成 `src-tauri/openwiki-server-<target-triple>`；当 `TARGET_TRIPLE` 与宿主三元组不同时自动加 `--target` 交叉编译。同时把产物复制为 `src-tauri/target/debug/sidecar/openwiki-server`（去掉 triple 后缀），供 `cargo dev` 运行时按 plugin-shell 的解析规则找到。

`src-tauri/tauri.conf.json` 中 `externalBin: ["openwiki-server"]`、`frontendDist: "../apps/web/dist"`、`beforeBuildCommand` 调 web build。运行时 `src-tauri/src/main.rs` 用 `.sidecar("openwiki-server")` 启动进程，并固定注入 `OPENWIKI_PORT=41888`；随后从 stdout 解析 `listening on http://127.0.0.1:<port>`，把地址写入 `window.__OPENWIKI_API__`。桌面端所有后端请求经 `ow_fetch` 命令用 reqwest 转发，绕开 WKWebView 对本地 http 的限制。

## 下载站与 Cloudflare 部署

`deno task download:build` 是一条串联任务：构建 `apps/download` → 把 `dist/client` 复制到 `cloudflare/public` → 运行 `scripts/finalize-download.ts`。该脚本从 `_shell.html` 的 bootstrap manifest 中提取 `/assets/index-*.js` 与样式表，注入 `<script type="module">` 和 `<link rel="stylesheet">` 生成 `index.html`。

`cloudflare/wrangler.jsonc` 声明 Worker 入口 `worker.js`、静态资源目录 `./public`（`not_found_handling: single-page-application`）以及 R2 绑定 `DEMO → openwiki-demo`。`cloudflare/worker.js` 三条路由：`/api/latest-release` 服务端代理 GitHub Releases（解析 302 的 tag 再抓 `expanded_assets` 页面，边缘缓存 600 秒，只缓存成功响应，规避匿名 API 限流）；`/demo/demo-app.mov` 从 R2 流式返回，绕开 Assets 25MB 上限；其余交给 `env.ASSETS`。

## 发版与 CI

推送 `v*` tag 触发 `.github/workflows/release.yml`：矩阵为 macOS arm64、macOS x86_64（在 arm runner 上交叉编译）、Ubuntu 22.04、Windows；每平台先 `deno task notices` 重新生成第三方许可清单，再以 `TARGET_TRIPLE` 编译 sidecar，最后由 `tauri-action` 发布 Release 与 `latest.json`。`tauri.conf.json` 的 updater endpoint 指向 `releases/latest/download/latest.json`，签名公钥内置于 `plugins.updater.pubkey`。同一工作流的 `download-page` 任务把 `./apps/download-page` 发布到 GitHub Pages。

`.github/workflows/ci.yml` 分三组：服务端 `deno check apps/server/main.ts` + e2e；Web 安装依赖、跑 notices 做新鲜度检查、构建；桌面矩阵编译 sidecar 并 `cargo check`。

## 日常使用

首次启动在「环境检测」页确认依赖，随后在「引入仓库」选择本地目录或远程 URL、挑选模型，任务面板会显示进度与 token 统计；免费额度耗尽时任务按 UTC 午夜倒计时暂停并自动续跑。「知识库管理」页可锁定（锁后禁止删除与重新生成）或删除知识库。

需要把知识库接入 Claude Code / opencode / Cursor 时，启用内置 MCP server：端点 `http://127.0.0.1:41888/mcp`（Streamable HTTP，无状态），桌面端端口固定，CLI/dev 模式端口动态需现场读取，细节见 `docs/mcp.md`。仓库自检与示例产出可用 `deno task wiki:example`；`scripts/export-wiki.ts` 按 `<dataDir> <repoId> <outDir>` 从 `wiki_page` 表导出已完成页面并生成目录页。