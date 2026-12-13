# 桌面壳与下载站

OpenWiki 有两条交付路径：一条是面向最终用户的 **Tauri v2 桌面应用**，另一条是面向访问者的 **下载站**。前者把 Deno 服务端打包成 sidecar 随应用分发；后者负责从 GitHub Releases 解析最新资产，并按平台给出下载入口。二者共享同一套版本号与发布产物。

## 桌面壳：托管 sidecar 的 Tauri 应用

桌面壳位于 `src-tauri/`。`Cargo.toml` 声明了 `tauri`、`tauri-plugin-shell`、`tauri-plugin-process`、`tauri-plugin-dialog`、`tauri-plugin-updater` 与 `reqwest` 等依赖，并启用了 `tray-icon`、`devtools` 特性。

`src-tauri/src/main.rs` 的启动流程是：注册插件 → 在 `setup` 中通过 `app.shell().sidecar("openwiki-server")` 拉起服务端 → 把 `OPENWIKI_PORT` 设为固定值 `41888` → 从 sidecar 的 stdout 读取监听地址 → 向主窗口注入 `window.__OPENWIKI_API__ = 'http://127.0.0.1:<port>'`。前端因此不需要动态端口协商，直接读取该全局变量即可访问后端。

```mermaid
flowchart LR
  A["OpenWiki 桌面进程<br/>src-tauri/src/main.rs"] -->|"spawn sidecar<br/>OPENWIKI_PORT=41888"| B["openwiki-server<br/>deno compile 产物"]
  B -->|"stdout: listening on ..."| A
  A -->|"eval 注入 window.__OPENWIKI_API__"| C["WebView<br/>apps/web/dist"]
  C -->|"HTTP API"| B
  C -->|"invoke ow_fetch"| D["Rust reqwest<br/>绕过 WKWebView 限制"]
```

除了启动 sidecar，`main.rs` 还暴露了一个 `#[tauri::command] ow_fetch`。它把方法、URL、请求头与请求体转发给 `reqwest`，由 Rust 网络栈完成请求，从而绕开 WKWebView 对本地 HTTP 访问的限制。`parse_port` 负责从形如 `[openwiki-server] listening on http://127.0.0.1:<port>` 的日志中提取端口。

构建配置集中在 `src-tauri/tauri.conf.json`：开发时执行 `deno task --cwd apps/web dev` 并加载 `http://127.0.0.1:5173`；构建时执行 `deno task --cwd apps/web build`，把 `../apps/web/dist` 作为 `frontendDist` 嵌入。窗口默认 1280×840、最小 960×600，CSP 设为 `null`。打包目标为 `all`，开启 `createUpdaterArtifacts`，并通过 `externalBin: ["openwiki-server"]` 把 sidecar 纳入安装包。`build.rs` 额外声明 `rerun-if-changed=../apps/web/dist`，避免增量构建复用旧前端产物。

自动更新由 `plugins.updater` 配置：公钥用于校验签名，`endpoints` 指向 GitHub Releases 的 `latest.json`。权限方面，`src-tauri/capabilities/default.json` 只作用于 `main` 窗口，授予 `core:default`、`updater:default`、`process:allow-restart`、`dialog:allow-open` 四项能力。

## sidecar 打包与发版流水线

`scripts/build-sidecar.sh` 负责把 `apps/server/main.ts` 编译成 sidecar。它先读取 `rustc -Vv` 的 host triple，也支持用 `TARGET_TRIPLE` 指定目标；同架构直接 `deno compile -A`，跨架构则加 `--target`。输出命名为 `src-tauri/openwiki-server-<target-triple>`，符合 Tauri `externalBin` 的命名约定；若存在 `src-tauri/target/debug`，还会复制一份无 triple 后缀的 `openwiki-server` 供 `cargo dev` 使用。

`.github/workflows/release.yml` 在推送 `v*` 标签时触发，矩阵覆盖 macOS Apple Silicon、macOS Intel（在 arm runner 上交叉编译）、Ubuntu 与 Windows。每个 job 依次安装依赖、构建 Web UI、生成第三方许可清单、编译对应架构 sidecar，再由 `tauri-action` 创建 GitHub Release 并上传更新产物。发布完成后，独立的 `download-page` job 用 `peaceiris/actions-gh-pages` 把 `apps/download-page` 发布到 GitHub Pages。

## React 下载站：apps/download

`apps/download` 是基于 TanStack Start（SPA 模式）、Tailwind v4 与 shadcn 风格组件的下载页。`vite.config.ts` 把产物输出到 `dist`；根目录 `deno.json` 的 `download:build` 任务会先构建，再把 `apps/download/dist/client/.` 复制到 `cloudflare/public/`，最后运行 `scripts/finalize-download.ts`。该脚本从 `_shell.html` 中解析入口 JS 与 CSS 路径，把 `<script type="module">` 和样式 `<link>` 注入，生成最终 `cloudflare/public/index.html`。

页面逻辑在 `apps/download/src/routes/index.tsx`。它维护中英双语字典与语言偏好（`localStorage` 的 `dw-lang`），用 `PLATFORMS` 的六组正则从 Release 资产名匹配 macOS arm64/x64、Windows、Linux deb/rpm/AppImage。下载源可在 GitHub 与国内加速前缀 `https://ghfast.top/` 之间切换，选择写入 `ow-download-source`。版本信息优先请求同域 `/api/latest-release`，失败后回退到 `api.github.com`。此外还有 3.2 秒自动轮播的截图区，以及 `ExampleWiki` 组件：它从 jsDelivr 读取 `docs/example-wiki/README.md` 的目录表，用 `marked` 渲染页面，英文缺失时回退中文。

## 静态下载页与 Cloudflare Worker

`apps/download-page/index.html` 是一个无构建依赖的单文件静态页：内联 CSS、`I18N` 字典、平台检测、Release 拉取与演示视频都在同一文件中完成，适合直接由 GitHub Pages 托管，作为轻量备用入口。

生产入口由 `cloudflare/worker.js` 与 `cloudflare/wrangler.jsonc` 提供。Worker 对 `/api/latest-release` 做服务端代理：不调用限额仅 60 次/小时/IP 的 GitHub API，而是请求 `releases/latest` 的 302 跳转解析 tag，再抓取 `expanded_assets` 页面提取资产链接，并以 10 分钟边缘缓存返回。`/demo/demo-app.mov` 从 R2 绑定的 `DEMO` 桶读取，绕开 Workers Assets 的 25MB 限制；其余路径交给 `ASSETS`，`not_found_handling` 设为 SPA 兜底。这样，下载站既能承受匿名访问流量，又能与桌面端的发布产物保持同步。