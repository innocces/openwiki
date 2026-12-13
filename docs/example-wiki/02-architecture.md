# 架构概览

OpenWiki 由三类产物、五个单元组成：Deno 工作区里的**服务端**与**Web 前端**（`deno.json` 的 `workspace` 声明了 `apps/server`、`apps/web`、`apps/download`）、Rust 编写的 **Tauri 桌面壳**（`src-tauri/`），以及部署在 Cloudflare 的**下载站**（`cloudflare/worker.js` + 静态资源）。四者的边界很清晰：所有业务状态只在服务端，其余单元都是它的外壳或分发通道。

## 部署单元

| 单元 | 入口 | 职责 | 产物 |
| --- | --- | --- | --- |
| 服务端 | `apps/server/main.ts` | 配置加载、DB 初始化、调度器、HTTP/SSE/MCP | `deno compile` 出的 `openwiki-server` 二进制 |
| Web 前端 | `apps/web/src/main.tsx` | 纯 UI，经 HTTP + SSE 访问服务端 | `apps/web/dist` 静态文件 |
| 桌面壳 | `src-tauri/src/main.rs` | 托管 sidecar、托盘、自动更新、请求转发 | 安装包 + `externalBin` |
| 下载站页面 | `apps/download/src` | 介绍页与下载入口 | 构建后拷入 `cloudflare/public/` |
| 边缘 Worker | `cloudflare/worker.js` | 静态兜底、Releases 代理、R2 视频 | Workers + Assets + R2 |

## 运行时边界

桌面形态下，`main.rs` 通过 `tauri_plugin_shell` 以固定端口 `41888` 拉起 sidecar，并从 stdout 里解析 `[openwiki-server] listening on http://127.0.0.1:<port>`，把地址注入 WebView 的 `window.__OPENWIKI_API__`。前端 `apps/web/src/api.ts` 读取这个全局变量作为 API `BASE`，因此 UI 不硬编码端口。

WebView 对本地 http 有限制，所以后端请求还会经 `ow_fetch` 命令走 Rust 的 `reqwest` 网络栈；shell 侧只做透明的 method/headers/body 转发，不掺业务逻辑。

```mermaid
flowchart LR
  subgraph Desktop["桌面应用（Tauri，src-tauri/）"]
    UI["WebView<br/>apps/web/dist"]
    RUST["ow_fetch 命令<br/>src-tauri/src/main.rs"]
  end

  subgraph ServerProc["sidecar 进程（apps/server/）"]
    API["handle()<br/>src/api.ts"]
    SSE["/api/events"]
    MCP["/mcp"]
    DB[("SQLite<br/>data dir")]
    SCH["scheduler<br/>src/scheduler.ts"]
  end

  UI -->|"window.__OPENWIKI_API__ + HTTP"| API
  UI -->|"ow_fetch (reqwest)"| RUST
  RUST --> API
  API --> DB
  API --> SSE --> UI
  API --> MCP
  SCH --> DB
  SCH -->|"publish()"| SSE
```

服务端内部是一条单进程流水线：`main.ts` 先 `loadConfig()` 再 `initDb()`，失败即 `Deno.exit(1)`；随后 `schedulerStart()` 起调度，`Deno.serve` 把每个请求交给 `handle()`。`handle()` 是无框架的路径分发器，覆盖 `/api/events`（SSE，15 秒心跳）、`/mcp`（POST JSON-RPC 2.0）、`/api/repos`、`/api/models`、`/api/setup/*` 等。任务状态变更通过 `publish()` 写入事件总线，再推给所有 SSE 订阅者。

## 构建与分发链路

- `deno task server:dev` / `web:dev` 分别开发服务端与前端；`web:build` 产出静态资源，直接作为 Tauri 的 `frontendDist`（`../apps/web/dist`）。
- `scripts/build-sidecar.sh` 调 `deno compile -A`，按目标三元组输出 `src-tauri/openwiki-server-<triple>`，与 `tauri.conf.json` 的 `externalBin: ["openwiki-server"]` 对齐，并额外复制一份到 `target/debug/` 供 `cargo dev` 使用。
- 下载站有独立链路：`deno task download:build` 构建 `apps/download`，把 `dist/client` 拷进 `cloudflare/public/`，再执行 `scripts/finalize-download.ts`，最后 `wrangler` 上传。Worker 里 `/api/latest-release` 不发 GitHub API（匿名限额易 403），而是解析 `releases/latest` 的 302 取 tag、再抓 `expanded_assets` 页面提取资产链接，成功响应在边缘缓存 10 分钟；`/demo/demo-app.mov` 走 R2 绑定 `DEMO`，绕开 Assets 的 25MB 限制。

一句话概括：**服务端是唯一有状态的核心，前端与桌面壳只是它的两种入口，下载站与 Worker 只负责把安装包送到用户手里**，三者互不共享代码，只共享 HTTP 契约。