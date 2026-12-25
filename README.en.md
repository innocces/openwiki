<div align="center">

<img src="apps/web/assets/icon.svg" width="72" alt="OpenWiki icon" />

# OpenWiki

**Turn any repository into a searchable knowledge base.**

[简体中文](README.md) · [English](README.en.md)

DeepWiki-style · Deno desktop app · AI via [OpenCode](https://opencode.ai) free models

</div>

---

### Features

- **Repo → Wiki**: local directory or remote URL; multi-page technical docs (structure planning → per-page generation → local index)
- **Refine existing wiki**: detects existing docs (`docs/wiki`, `wiki/` and similar); keeps what works, fills gaps, upgrades stale content
- **Editor-grade code rendering**: shiki syntax highlighting for all languages, line numbers, one-click copy; Mermaid diagrams and inline images open full-screen with download
- **Reading experience**: on-page TOC, previous/next navigation, copy page as Markdown; search hits are highlighted
- **Custom themes**: dark / light / system + 5 accent colors, applied to UI, wiki prose and code blocks
- **Quota-aware resume**: jobs pause on free-quota exhaustion (UTC-midnight countdown) and resume from the last checkpoint — no wasted tokens
- **Token stats**: the job panel shows input / output / total tokens and LLM call count in real time
- **Knowledge base management**: lock / unlock / delete in a dedicated page (locked bases cannot be deleted or regenerated), plus quick delete per sidebar item
- **Model inspection**: OpenCode free-model list refreshed every 6h with transparent scoring; expired models auto-switch (opt-in) or hand-pick
- **Local search**: SQLite FTS5 full-text index works offline; optional embedding key for hybrid semantic search; cross-repo search & Q&A with wiki labels and jump-to-wiki links
- **MCP server**: expose generated knowledge bases to Claude Code / opencode / other MCP clients; built-in sandboxed file tools (list / read / search source files), no extra filesystem server — see [docs/mcp.en.md](docs/mcp.en.md)
- **Bot workspace**: multiple DingTalk/Feishu bots (global or wiki-bound) answer questions from project wikis (code refs + git commit inference) via an outbound-polling Cloudflare Worker relay — no public inbound needed. Status-first streamed replies, AES-256-GCM encrypted secrets with masked API, hard rules, and PR/MRs created only after your confirmation with structured descriptions — see [docs/bots.md](docs/bots.md)
- **Auto-increment**: repo commit/content fingerprints are checked every 5 minutes to upgrade wikis automatically; regressing to an older commit or a divergence pauses sync to avoid pollution. The wiki "Git" tab highlights the commit that triggered the sync
- **Per-wiki settings**: configure model, Git baseline, bot binding, hard rules and local agent tools (opencode / Claude / Codex / Pi via CLI, service or daemon) independently for each wiki
- **Offline sharing**: export a whole wiki as a single self-contained HTML file (TOC + styles) or Markdown; every release ships `deps-licenses.yaml` listing all dependencies and licenses for that version
- **Presentation mode**: auto-generated slides from wiki pages, fullscreen with arrow-key navigation
- **i18n**: Simplified Chinese / English UI switcher
- **Legal info**: third-party licenses, disclaimers and model privacy notices built in

### Screenshots

| | |
|---|---|
| ![Wiki reader](docs/screenshots/wiki-reader.png) | ![Ask](docs/screenshots/ask.png) |
| *Wiki reader: TOC · Mermaid · bilingual · find · HTML export* | *Ask: single or all knowledge bases, sources and persisted history* |
| ![Knowledge graph](docs/screenshots/graph.png) | ![Slides](docs/screenshots/slides.png) |
| *Radial graph: zoom / pan / click to open a page* | *Slides: auto-generated from wiki, arrow keys to navigate* |
| ![Shortcuts](docs/screenshots/shortcuts.png) | |
| *Radial graph: zoom / pan / click to open a page* | *Shortcuts: `/` search · `?` help · find and navigate* |
| ![Knowledge bases](docs/screenshots/repos.png) | |
| *Knowledge bases: lock / unlock · delete · DB export* | |
| ![Add repository](docs/screenshots/add-repo.png) | ![Models](docs/screenshots/models.png) |
| *Add repository: native folder picker / remote URL · model picker* | *Models: free-model list with transparent scoring* |
| ![Search](docs/screenshots/search.png) | ![Environment](docs/screenshots/setup.png) |
| *Local full-text search (offline · highlighted hits)* | *Environment: guided install with China-mirror option* |
| ![Legal](docs/screenshots/licenses.png) | |
| *Legal: licenses · disclaimers · privacy notices* | |
| ![Bot workspace](docs/screenshots/bots.png) | |
| *Bot workspace: DingTalk/Feishu Q&A · relay · PR/MR* | |

Download page (Cloudflare Workers, built with TanStack Start + shadcn/ui + Tailwind v4 via `deno task download:build`):

![Download page](docs/screenshots/download-page.png)

The download page lets you switch between GitHub and a China-friendly mirror, and preview every page of the example wiki below (with Chinese/English switching).

### Example output

[docs/example-wiki](docs/example-wiki) is generated by `deno task wiki:example` through the **local OpenWiki app** from **this repository's full contents** (real output, not demo content), with Chinese and English produced together (`en/` subdirectory). Re-run it after each iteration to verify new content is picked up incrementally. The links below are maintained automatically:

<!-- example-wiki:start -->

| Page (English / 中文) | Summary |
|---|---|
| [Overview](docs/example-wiki/en/01-overview.md) / [总体介绍](docs/example-wiki/01-overview.md) | Introduces OpenWiki's positioning and goals, explaining how it turns any Git repository into a searchable, conversational DeepWiki-style local documentation site. |
| [Architecture Overview](docs/example-wiki/en/02-architecture.md) / [架构概览](docs/example-wiki/02-architecture.md) | Surveys the system from a process and deployment-unit perspective, covering the boundaries and collaboration between the Deno server, React web frontend, Tauri desktop shell, download site and Cloudflare Worker. |
| [Server Core](docs/example-wiki/en/03-server-core.md) / [服务端核心](docs/example-wiki/03-server-core.md) | Explains the core skeleton of apps/server: bootstrap entry, HTTP API routing, configuration loading, event bus, scheduling, i18n and setup flow. |
| [Web Frontend](docs/example-wiki/en/04-web-frontend.md) / [Web 前端](docs/example-wiki/04-web-frontend.md) | Covers the apps/web entry point, API client, Markdown and code rendering, theming and i18n, and how the Wiki, Search and Ask views are organized. |
| [Desktop Shell & Download Site](docs/example-wiki/en/05-desktop-shell.md) / [桌面壳与下载站](docs/example-wiki/05-desktop-shell.md) | Describes the Tauri v2 desktop app's build and capability configuration, the sidecar packaging script, and the download frontend plus static download-page entry. |
| [Data Flow & Pipeline](docs/example-wiki/en/06-data-pipeline.md) / [数据流与处理管线](docs/example-wiki/06-data-pipeline.md) | Follows the main line from repository ingestion to final page output, describing the inputs, outputs, event flow and export path of the ingest, indexer and llmtask stages. |
| [Storage Layer & Adapters](docs/example-wiki/en/07-storage-layer.md) / [存储层与多后端适配](docs/example-wiki/07-storage-layer.md) | Explains the storage adapter abstraction and its SQLite, PostgreSQL, Cloudflare D1 and mirror-sync implementations, along with database initialization and migration. |
| [LLM Integration & Task Orchestration](docs/example-wiki/en/08-llm-integration.md) / [LLM 集成与任务编排](docs/example-wiki/08-llm-integration.md) | Describes how repository classification, the OpenCode client wrapper, llmtask orchestration, model health-check switching and quota pause/resume drive documentation generation. |
| [MCP Interface](docs/example-wiki/en/09-mcp-interface.md) / [MCP 接口](docs/example-wiki/09-mcp-interface.md) | Introduces the MCP tools and resource protocol exposed over Streamable HTTP, the sandboxed file-access capabilities, and their end-to-end test coverage. |
| [Search & Ask](docs/example-wiki/en/10-search-ask.md) / [检索与问答](docs/example-wiki/10-search-ask.md) | Describes the FTS5 full-text and optional hybrid semantic retrieval chain, the Ask view's Q&A request flow, and frontend-backend collaboration for search and ask. |
| [Licensing & Quota Management](docs/example-wiki/en/11-licensing-quota.md) / [许可与配额管理](docs/example-wiki/11-licensing-quota.md) | Explains open-source license detection and third-party notice generation, LLM quota metering with pause/resume scheduling, and the Setup and Licenses view interactions. |
| [Testing Strategy](docs/example-wiki/en/12-testing-strategy.md) / [测试策略](docs/example-wiki/12-testing-strategy.md) | Outlines the e2e-centric test layout, how the sample-repo fixture is constructed, and the dependency checks and quality gates in CI. |
| [Deployment & Usage](docs/example-wiki/en/13-deployment-usage.md) / [部署与使用](docs/example-wiki/13-deployment-usage.md) | Summarizes the build and release flow for the local Deno server, Vite frontend, Tauri desktop bundle and Cloudflare Worker static deployment, plus day-to-day usage. |

<!-- example-wiki:end -->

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
