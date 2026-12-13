# Web 前端

`apps/web` 是 OpenWiki 的浏览器界面层，同时被 Tauri 桌面壳直接加载。它不承担检索、生成等业务逻辑，只负责把 `/api/*` 的结果渲染成可读的 wiki。

## 入口与外壳

`apps/web/src/main.tsx` 只做四件事：先 `applyTheme()` 把持久化的主题写进 `documentElement`，导入 `./i18n/index.ts` 完成 i18next 初始化，然后用 `createRoot` 挂载 `<App />`，外面包一层 `TooltipProvider` 与 sonner 的 `<Toaster />`。

`apps/web/src/App.tsx` 是单页壳：左侧是仓库列表 + 工具导航，右侧按 `View` 联合类型做条件渲染：

```ts
export type View =
  | { kind: "wiki"; repoId: number }
  | { kind: "search" } | { kind: "ask" }
  | { kind: "models" } | { kind: "repos" }
  | { kind: "setup" } | { kind: "licenses" };
```

App 挂载时调用 `refreshRepos()` 拉 `/api/repos`，并订阅 `openEvents()` 的 `repo:update` / `job:update` 事件刷新列表；任务进入 `done`、`waiting_quota`、`model_expired` 等状态时用 toast 提示。删除、主题选择、检查更新分别由 App 内的 Dialog 处理，仓库删除后通过 `closeDeletedRepo` 关闭当前视图而不自动跳到别的库。

## API 客户端

`apps/web/src/api.ts` 统一封装请求。关键是 `resolveBase()`：桌面端等 `window.__OPENWIKI_API__` 注入，或轮询固定端口 `41888` 的 `/api/info` 直到 sidecar 就绪；浏览器/开发模式返回空前缀，交给 `vite.config.ts` 的 `/api`、`/mcp` 代理转发到 `OPENWIKI_PORT`（默认 58080）。桌面端所有请求走 `tauriFetch`/`desktopFetch`，最终调用 Rust 侧 `ow_fetch`，绕开 WKWebView 对本地 http 的限制。

```mermaid
flowchart TD
  A[api path] --> B{resolveBase}
  B -->|__OPENWIKI_API__ 已注入| C[sidecar base]
  B -->|桌面但未注入| D[轮询 127.0.0.1:41888/api/info]
  B -->|浏览器 / dev| E[空前缀 → Vite 代理]
  C --> F[desktopFetch → invoke ow_fetch]
  D --> F
  E --> G[fetch 同源 /api]
```

`api<T>()` 会从 `localStorage` 的 `openwiki-lang` 读语言写进 `Accept-Language`，让后端自带文案按语言返回。`openEvents()` 在浏览器用原生 `EventSource` 订阅 `/api/events`；桌面端退化为每 1800ms 轮询 `/api/jobs`、`/api/repos` 并做文本差分，合成同样形状的事件。

## Markdown、代码与图表

`apps/web/src/components/Markdown.tsx` 用 `marked` 把文本解析成 HTML 写入容器，再对 DOM 做增强：`pre > code` 被替换成 React `CodeBlock`；`language-mermaid` 的代码块先经 `sanitizeMermaid()` 给含特殊字符的节点标签补引号，再由 mermaid 渲染成 SVG。此外还处理标题锚点（供页内目录跳转）、`findText` 的 `<mark>` 高亮、正文中文件路径点击后请求 `/api/repos/:id/file` 预览源码，以及图片与图表的全屏查看、SVG/PNG 下载。

`apps/web/src/components/CodeBlock.tsx` 按需 `import("shiki")`，先只加载 `typescript/javascript/tsx/json`，其余语言在首次遇到时 `loadLanguage`，未知语言回退为纯文本。主题固定用 `github-dark-default` / `github-light-default`，通过 `subscribeTheme` 在切换主题时重新高亮；顶部提供语言标签、行号开关与复制按钮。

## 主题与 i18n

`apps/web/src/theme.ts` 定义 `dark | light | system` 三种模式与 `ACCENTS`（violet、green、blue、orange、rose，均为 oklch 值）。`applyTheme()` 切换 `light` class，并把主色写入 `--primary`、`--ring`、`--chart-1`、`--sidebar-primary` 等 CSS 变量——Markdown 的 `.wiki-prose` 和 `.code-block` 也引用这些变量，因此正文与代码块会随主题同步变化。主题变化通过 `listeners` 集合广播。

`apps/web/src/i18n/index.ts` 内置 `zh-CN` 与 `en` 两份完整字典，语言存于 `openwiki-lang`，首次按 `navigator.language` 猜测，`fallbackLng` 为 `zh-CN`。组件统一用 `useTranslation()` 取文案。

## 主要视图

- `views/WikiView.tsx`：最重的视图。目录树 + `Markdown` 正文 + 生成步骤时间线 + 额度倒计时 + token 统计；「图谱」标签用 mermaid `flowchart TD` 从 `pages` 的父子关系现算页面结构图；模型失效时弹窗拉 `/api/models` 让用户换模型后 `POST /api/jobs/:id/retry`。
- `views/SearchView.tsx`：选库后请求 `/api/search?repoId=&q=`，用 `Highlight` 组件按词高亮路径与正文片段，并显示 `score`。
- `views/AskView.tsx`：请求 `POST /api/qa`，助手回复用 `Markdown` 渲染并展示 `sources`；每个库的最近 30 条对话存在 `openwiki-ask-<repoId>` 里。
- `views/ModelsView.tsx`、`ReposView.tsx`、`SetupView.tsx`、`LicensesView.tsx` 分别是模型清单、库管理（锁定/删除）、环境检测与法律信息；`views/AddRepoDialog.tsx` 负责引入本地目录或远程 URL。

界面基础组件集中在 `apps/web/src/components/ui/`（badge、button、card、dialog、input、misc、select），风格统一由 `apps/web/src/index.css` 的变量与 Tailwind 提供。