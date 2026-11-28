# OpenWiki

<div align="center">

**把任何仓库，变成可检索的知识库。**
**Turn any repository into a searchable knowledge base.**

[简体中文](#简体中文) · [English](#english)

DeepWiki 风格 · Deno 桌面应用 · AI 能力来自 [OpenCode](https://opencode.ai) 免费模型

</div>

---

## 简体中文

OpenWiki 在本地为你的代码仓库生成 DeepWiki 风格的技术文档：架构、数据流、关键机制，逐页成文、全文可检索、可对话问答。额度耗尽时自动等待重置并续跑。

### 功能

- **仓库 → Wiki**：本地目录或远程 URL，自动生成多页技术文档（结构规划 → 逐页成文 → 本地索引）
- **完善已有 wiki**：识别仓库中已有文档（`docs/wiki`、`wiki/` 等），保留优点、补齐缺失、升级过时内容
- **演示视频**：[60 秒基础操作演示](https://openwiki-download.<ACCOUNT>.workers.dev/demo/demo.webm)（见下载页）
- **编辑器风代码渲染**：shiki 全语言语法高亮、行号、一键复制；Mermaid 架构图
- **额度续跑**：免费额度耗尽自动暂停（UTC 午夜重置倒计时），重置后从断点续跑，不重复消耗
- **模型巡检**：每 6 小时拉取 OpenCode 免费模型清单，评分推荐（依据透明展示），模型失效自动切换或交由用户选择
- **本地检索**：SQLite FTS5 全文索引离线可用；可选配置 embedding key 启用语义混合检索
- **MCP server**：把已生成的知识库接入 Claude Code / opencode 等客户端 —— 接入指南见 [docs/mcp.md](docs/mcp.md)
- **国际化**：界面简体中文 / English 一键切换
- **法律信息**：第三方许可、免责声明、模型隐私提示内置应用

### 截图

| | |
|---|---|
| ![Wiki 阅读器](docs/screenshots/wiki-reader.png) | ![引入仓库](docs/screenshots/add-repo.png) |
| *Wiki 阅读器：目录树 · Mermaid 图 · shiki 代码高亮* | *引入仓库：本地目录 / 远程 URL · 模型选择* |
| ![模型管理](docs/screenshots/models.png) | ![检索](docs/screenshots/search.png) |
| *模型管理：免费模型清单 · 透明评分依据* | *本地全文检索（离线可用）* |
| ![环境检测](docs/screenshots/setup.png) | ![法律信息](docs/screenshots/licenses.png) |
| *环境检测：缺失说明 + 引导安装（支持国内镜像）* | *法律信息：许可 · 免责 · 隐私提示* |

下载页（GitHub Pages）：

![下载页](docs/screenshots/download-page.png)

### 示例输出

[docs/example-wiki](docs/example-wiki) 是 OpenWiki 对**本仓库自身**运行生成管线的示例（演示内容）：

| 页面 | 说明 |
|---|---|
| [项目总览](docs/example-wiki/01-overview.md) | 仓库的用途、范围与整体结构 |
| [架构概览](docs/example-wiki/02-architecture.md) | 模块划分与数据流 |
| [数据持久层](docs/example-wiki/03-data-persistence.md) | SQLite 模式与任务 checkpoint 机制 |
| [任务调度与额度续跑](docs/example-wiki/04-scheduling.md) | 队列状态机、quota 等待与模型切换 |

### 开发

```bash
deno install                    # 安装 npm 依赖（node_modules）
deno task server:dev            # 后端（默认随机端口，OPENWIKI_PORT 可固定）
deno task web:dev               # 前端（Vite，代理到 OPENWIKI_PORT）
deno task server:test           # 后端 e2e（fake LLM 模式，无需模型额度）
deno task notices               # 重新生成 THIRD_PARTY_NOTICES.md
./scripts/build-sidecar.sh      # deno compile → src-tauri/sidecar/
cd src-tauri && cargo build     # 桌面壳
```

无额度/无网调试：`OPENWIKI_FAKE_LLM=1`；注入额度错误：`OPENWIKI_FAKE_QUOTA_FAIL=N`；注入模型失效：`OPENWIKI_FAKE_MODEL_FAIL=1`。

### 架构

```
Tauri v2 壳 (Rust, src-tauri)
 ├─ WebView UI (React + Tailwind v4 + shadcn/ui, apps/web)
 └─ sidecar: openwiki-server (deno compile, apps/server)
      ├─ repomix 库（仓库打包）
      ├─ opencode service / CLI 客户端（免费模型执行 agent 任务）
      ├─ 调度器（SQLite 持久化任务队列 + 额度暂停/续跑 + 模型失效处理）
      ├─ FTS5 检索 + 可选语义
      └─ MCP server
```

### 发版

打 tag（`v*`）触发 `.github/workflows/release.yml`：macOS（Apple Silicon + Intel）/ Windows / Linux 矩阵构建 → GitHub Release + `latest.json`（内置 updater 自动更新）；下载页同步发布 GitHub Pages。

### 许可

[MIT](LICENSE)。第三方组件许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 与应用内「法律信息」页。

共建指南见 [CONTRIBUTING.md](CONTRIBUTING.md) / Contributing guide: [CONTRIBUTING.md](CONTRIBUTING.md)。

---

## English

OpenWiki generates DeepWiki-style technical docs for your code, locally: architecture, data flow, key mechanisms — page by page, full-text searchable, with Q&A. When free-model quota runs out it waits for the reset and resumes automatically.

### Features

- **Repo → Wiki**: local directory or remote URL; multi-page technical docs (structure planning → per-page generation → local index)
- **Refine existing wiki**: detects existing docs (`docs/wiki`, `wiki/` and similar); keeps what works, fills gaps, upgrades stale content
- **Editor-grade code rendering**: shiki syntax highlighting for all languages, line numbers, one-click copy; Mermaid diagrams
- **Quota-aware resume**: jobs pause on free-quota exhaustion (UTC-midnight countdown) and resume from the last checkpoint — no wasted tokens
- **Model inspection**: OpenCode free-model list refreshed every 6h with transparent scoring; expired models auto-switch (opt-in) or hand-pick
- **Local search**: SQLite FTS5 full-text index works offline; optional embedding key for hybrid semantic search
- **MCP server**: expose generated knowledge bases to Claude Code / opencode / other MCP clients — see [docs/mcp.md](docs/mcp.md)
- **i18n**: Simplified Chinese / English UI switcher
- **Legal info**: third-party licenses, disclaimers and model privacy notices built in

### Screenshots

| | |
|---|---|
| ![Wiki reader](docs/screenshots/wiki-reader.png) | ![Add repository](docs/screenshots/add-repo.png) |
| *Wiki reader: TOC · Mermaid diagrams · shiki highlighting* | *Add repository: local dir / remote URL · model picker* |
| ![Models](docs/screenshots/models.png) | ![Search](docs/screenshots/search.png) |
| *Models: free-model list with transparent scoring* | *Local full-text search (offline)* |
| ![Environment](docs/screenshots/setup.png) | ![Legal](docs/screenshots/licenses.png) |
| *Environment: guided install with China-mirror option* | *Legal: licenses · disclaimers · privacy notices* |

Download page (GitHub Pages):

![Download page](docs/screenshots/download-page.png)

### Example output

[docs/example-wiki](docs/example-wiki) is OpenWiki's generated output **for this very repository** (demo content):

| Page | Summary |
|---|---|
| [Overview](docs/example-wiki/01-overview.md) | purpose, scope and structure |
| [Architecture](docs/example-wiki/02-architecture.md) | modules and data flow |
| [Data persistence](docs/example-wiki/03-data-persistence.md) | SQLite schema and job checkpoints |
| [Scheduling & quota resume](docs/example-wiki/04-scheduling.md) | queue state machine, quota waiting, model switching |

### Development

```bash
deno install                    # install npm deps (node_modules)
deno task server:dev            # backend (random port; pin with OPENWIKI_PORT)
deno task web:dev               # frontend (Vite, proxies to OPENWIKI_PORT)
deno task server:test           # backend e2e (fake LLM mode — no model quota needed)
deno task notices               # regenerate THIRD_PARTY_NOTICES.md
./scripts/build-sidecar.sh      # deno compile → src-tauri/sidecar/
cd src-tauri && cargo build     # desktop shell
```

Debug without quota/network: `OPENWIKI_FAKE_LLM=1`; inject quota errors: `OPENWIKI_FAKE_QUOTA_FAIL=N`; inject model expiry: `OPENWIKI_FAKE_MODEL_FAIL=1`.

### Architecture

```
Tauri v2 shell (Rust, src-tauri)
 ├─ WebView UI (React + Tailwind v4 + shadcn/ui, apps/web)
 └─ sidecar: openwiki-server (deno compile, apps/server)
      ├─ repomix library (repository packing)
      ├─ opencode service / CLI client (free models run agent tasks)
      ├─ scheduler (SQLite-backed job queue + quota pause/resume + model-expiry handling)
      ├─ FTS5 search + optional semantic
      └─ MCP server
```

### Release

Tag `v*` triggers `.github/workflows/release.yml`: matrix builds for macOS (Apple Silicon + Intel) / Windows / Linux → GitHub Release + `latest.json` (built-in updater); the download page is published to GitHub Pages.

### License

[MIT](LICENSE). Third-party licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and the in-app Legal page.

See [CONTRIBUTING.md](CONTRIBUTING.md) for contributing guidelines.
